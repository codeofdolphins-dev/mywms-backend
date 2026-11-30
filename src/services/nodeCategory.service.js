import { Op } from "sequelize";

/**
 * Product-category restrictions on business nodes (tenant DB).
 *
 * A node with no NodeCategories rows is UNRESTRICTED — it may stock any product.
 * A node with rows may only stock products tagged with one of those categories,
 * or with a descendant of one of them (so a node allowed "IML" also accepts
 * "IML > 60 UP").
 *
 * Restrictions are declared against top-level categories (`Category.parent_id = null`).
 */

/**
 * Normalise whatever the client sent into a unique array of positive integers.
 * Accepts a real array, a JSON-encoded array (multipart form fields are strings),
 * a comma separated list, or a single id.
 *
 * @param {*} raw value from req.body
 * @returns {number[]} unique ids, empty array when nothing usable was sent
 */
export function parseCategoryIds(raw) {
    if (raw === undefined || raw === null || raw === "") return [];

    let value = raw;

    if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed === "") return [];
        try {
            value = JSON.parse(trimmed);
        } catch {
            value = trimmed.split(",");
        }
    }

    if (!Array.isArray(value)) value = [value];

    const ids = value
        .map(item => (item && typeof item === "object") ? (item.id ?? item.value) : item)
        .map(item => Number(item))
        .filter(item => Number.isInteger(item) && item > 0);

    return [...new Set(ids)];
}

/**
 * Replace a node's category restrictions with `categoryIds`.
 * An empty array clears them, leaving the node unrestricted.
 *
 * @param {Object} models req.dbModels
 * @param {number} nodeId BusinessNode id
 * @param {number[]} categoryIds top-level Category ids
 * @param {Object} transaction sequelize transaction
 * @throws {Error} when an id is unknown or is not a top-level category
 */
export async function syncNodeCategories(models, nodeId, categoryIds, transaction) {
    const { NodeCategories, Category } = models;

    if (categoryIds.length > 0) {
        const categories = await Category.findAll({
            where: { id: { [Op.in]: categoryIds } },
            attributes: ["id", "name", "parent_id"],
            transaction,
        });

        if (categories.length !== categoryIds.length) {
            const found = new Set(categories.map(c => c.id));
            const missing = categoryIds.filter(id => !found.has(id));
            throw new Error(`Unknown product category id: ${missing.join(", ")}`);
        }

        const nested = categories.filter(c => c.parent_id !== null);
        if (nested.length > 0) {
            throw new Error(`Product category must be a top-level category: ${nested.map(c => c.name).join(", ")}`);
        }
    }

    await NodeCategories.destroy({ where: { business_node_id: nodeId }, transaction });

    if (categoryIds.length > 0) {
        await NodeCategories.bulkCreate(
            categoryIds.map(category_id => ({ business_node_id: nodeId, category_id })),
            { transaction }
        );
    }
}

/**
 * Expand category ids to include every descendant, so a rule written against
 * "IML" also covers "IML > 60 UP".
 *
 * @param {Object} models req.dbModels
 * @param {Array<number>} categoryIds starting ids
 * @param {Object} [transaction] sequelize transaction
 * @returns {Promise<Set<number>>} the given ids plus all of their descendants
 */
export async function expandCategoryIds(models, categoryIds, transaction) {
    const { Category } = models;

    const expanded = new Set((categoryIds || []).map(Number).filter(Boolean));
    let frontier = [...expanded];

    while (frontier.length > 0) {
        const children = await Category.findAll({
            where: { parent_id: { [Op.in]: frontier } },
            attributes: ["id"],
            raw: true,
            transaction,
        });

        frontier = children.map(c => c.id).filter(id => !expanded.has(id));
        frontier.forEach(id => expanded.add(id));
    }

    return expanded;
}

/**
 * Every category id a node may stock — the categories assigned to it plus all
 * of their descendants.
 *
 * @param {Object} models req.dbModels
 * @param {number} nodeId BusinessNode id
 * @param {Object} [transaction] sequelize transaction
 * @returns {Promise<Set<number>|null>} null when the node is unrestricted
 */
export async function getAllowedCategoryIdsForNode(models, nodeId, transaction) {
    const { NodeCategories } = models;

    if (!nodeId) return null;

    const assigned = await NodeCategories.findAll({
        where: { business_node_id: Number(nodeId) },
        attributes: ["category_id"],
        raw: true,
        transaction,
    });
    if (assigned.length === 0) return null;

    return expandCategoryIds(models, assigned.map(row => row.category_id), transaction);
}

/**
 * Throw when any of `productIds` may not be stocked at `nodeId`.
 * No-op when the node is unrestricted or no products were given.
 *
 * Call this inside the request's transaction, before stock is written.
 *
 * @param {Object} models req.dbModels
 * @param {number} nodeId destination BusinessNode id
 * @param {Array<number|string>} productIds products entering the node
 * @param {Object} [transaction] sequelize transaction
 * @throws {Error} naming the rejected products
 */
export async function assertProductsAllowedForNode(models, nodeId, productIds, transaction) {
    const { CategoryProducts, Product, BusinessNode } = models;

    /** callers pass req.body.items straight through, and some default it to {} */
    const ids = [...new Set((Array.isArray(productIds) ? productIds : []).map(Number).filter(Boolean))];
    if (ids.length === 0) return;

    const allowed = await getAllowedCategoryIdsForNode(models, nodeId, transaction);
    if (!allowed) return;

    const tagged = await CategoryProducts.findAll({
        where: { product_id: { [Op.in]: ids } },
        attributes: ["product_id", "category_id"],
        raw: true,
        transaction,
    });

    const allowedByProduct = new Map(ids.map(id => [id, false]));
    tagged.forEach(({ product_id, category_id }) => {
        if (allowed.has(category_id)) allowedByProduct.set(product_id, true);
    });

    const rejected = ids.filter(id => !allowedByProduct.get(id));
    if (rejected.length === 0) return;

    const [products, node] = await Promise.all([
        Product.findAll({
            where: { id: { [Op.in]: rejected } },
            attributes: ["id", "name", "sku"],
            raw: true,
            transaction,
        }),
        BusinessNode.findByPk(Number(nodeId), { attributes: ["id", "name"], transaction }),
    ]);

    const names = rejected.map(id => {
        const product = products.find(p => p.id === id);
        return product ? (product.name || product.sku || `#${id}`) : `#${id}`;
    });

    throw new Error(`${names.join(", ")} cannot be stocked at ${node?.name || `node #${nodeId}`} — outside its allowed product categories!!!`);
}
