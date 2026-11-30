import { Op } from "sequelize";
import { asyncHandler } from "../utils/asyncHandler.js";

/**
 * Query/body flags arrive as strings, and "false" / "0" are both truthy,
 * so they can never be read with a plain truthiness check.
 */
const toBoolean = (value, fallback = false) => {
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value === "boolean") return value;
    const normalized = String(value).trim().toLowerCase();
    if (["true", "1", "yes"].includes(normalized)) return true;
    if (["false", "0", "no"].includes(normalized)) return false;
    return fallback;
};

const toPositiveInt = (value) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/** `parent_id` sent as "", null, 0 or "null" means "move to top level" */
const isClearParent = (value) => (
    value === null
    || value === ""
    || Number(value) === 0
    || String(value).trim().toLowerCase() === "null"
);

/**
 * True when `categoryId` is `startId` itself or one of its ancestors — i.e.
 * re-parenting `categoryId` under `startId` would create a cycle.
 */
const wouldCreateCycle = async (Category, categoryId, startId, transaction) => {
    let cursor = startId;
    const seen = new Set();

    while (cursor) {
        const current = Number(cursor);
        if (current === Number(categoryId)) return true;
        if (seen.has(current)) break;   // already-broken data: stop instead of looping forever
        seen.add(current);

        const node = await Category.findByPk(current, {
            attributes: ["id", "parent_id"],
            raw: true,
            transaction,
        });
        cursor = node?.parent_id ?? null;
    }

    return false;
};

/**
 * Every id in the subtree rooted at `categoryId`, the root included.
 *
 * @returns {Promise<number[]>} ids, parents before children
 */
const collectSubtreeIds = async (Category, categoryId, transaction) => {
    const ids = [Number(categoryId)];
    let frontier = [Number(categoryId)];

    while (frontier.length > 0) {
        const children = await Category.findAll({
            where: { parent_id: { [Op.in]: frontier } },
            attributes: ["id"],
            raw: true,
            transaction,
        });

        frontier = children
            .map(child => Number(child.id))
            .filter(id => !ids.includes(id));   // guards against cyclic data
        ids.push(...frontier);
    }

    return ids;
};

// GET
const allCategoryList = asyncHandler(async (req, res) => {
    const { Category } = req.dbModels;
    try {
        const { id = null, name = null } = req.query;
        const noLimit = toBoolean(req.query.noLimit);
        const page = toPositiveInt(req.query.page) || 1;
        const limit = toPositiveInt(req.query.limit) || 10;
        const offset = (page - 1) * limit;

        const categoryId = id ? toPositiveInt(id) : null;
        if (id && !categoryId) return res.status(400).json({ success: false, code: 400, message: "Invalid category id!!!" });

        const filters = [
            ...(categoryId ? [{ id: categoryId }] : []),
            ...(name ? [{ name: { [Op.iLike]: `%${String(name).trim()}%` } }] : []),
        ];

        const category = await Category.findAndCountAll({
            where: filters.length > 0 ? { [Op.or]: filters } : { parent_id: null },
            include: {
                model: Category,
                as: 'subcategories',
                include: {
                    model: Category,
                    as: 'subcategories',
                }
            },
            /** without this the subcategory joins multiply the count */
            distinct: true,
            ...(noLimit ? {} : { limit, offset }),
            order: [['createdAt', 'ASC']]
        });

        const totalItems = category.count;
        const totalPages = Math.ceil(totalItems / limit);

        return res.status(200).json({
            success: true,
            code: 200,
            message: "Fetched Successfully.",
            data: category.rows,
            ...(noLimit
                ? {}
                : {
                    meta: {
                        totalItems,
                        totalPages,
                        currentPage: page,
                        limit
                    }
                }
            ),
        });
    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

// POST
const createCategory = asyncHandler(async (req, res) => {
    const { Category } = req.dbModels;
    const transaction = await req.dbObject.transaction();
    try {
        const { name = "", description = "", parent_id = "" } = req.body;

        const categoryName = String(name).trim();
        if (!categoryName) {
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Name is required!!!" });
        }

        let parentId = null;
        if (parent_id !== undefined && !isClearParent(parent_id)) {
            parentId = toPositiveInt(parent_id);
            if (!parentId) {
                await transaction.rollback();
                return res.status(400).json({ success: false, code: 400, message: "Invalid parent id!!!" });
            }

            const parent = await Category.findByPk(parentId, { transaction });
            if (!parent) {
                await transaction.rollback();
                return res.status(404).json({ success: false, code: 404, message: `Parent id not found!!!` });
            }
        }

        /** names only have to be unique among siblings, so the same subcategory
         *  name can live under two different parents */
        const isExists = await Category.findOne({
            where: { name: { [Op.iLike]: categoryName }, parent_id: parentId },
            transaction,
        });
        if (isExists) {
            await transaction.rollback();
            return res.status(409).json({ success: false, code: 409, message: `Category ${categoryName} is already exists!!!` });
        }

        const category = await Category.create({
            name: categoryName,
            description: description ? String(description).trim() : null,
            parent_id: parentId
        }, { transaction });

        await transaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Category added successfully.", data: category });

    } catch (error) {
        await transaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

/**
 * Deletes a category together with its whole subtree. The product tagging
 * (`CategoryProducts`) and the node stocking rules (`NodeCategories`) of every
 * deleted category go with it — the products themselves are untouched — and the
 * response reports how much was removed.
 */
const deleteCategory = asyncHandler(async (req, res) => {
    const { Category, CategoryProducts, NodeCategories } = req.dbModels;
    const transaction = await req.dbObject.transaction();
    try {
        const categoryId = toPositiveInt(req.params.id);
        if (!categoryId) {
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Invalid category id!!!" });
        }

        const category = await Category.findByPk(categoryId, { transaction });
        if (!category) {
            await transaction.rollback();
            return res.status(404).json({ success: false, code: 404, message: "Category not found!!!" });
        }

        const subtreeIds = await collectSubtreeIds(Category, categoryId, transaction);

        /** counted before the delete, only so the caller can see what went with it */
        const removedProductTags = CategoryProducts
            ? await CategoryProducts.count({ where: { category_id: { [Op.in]: subtreeIds } }, transaction })
            : 0;
        const removedNodeAssignments = NodeCategories
            ? await NodeCategories.count({ where: { category_id: { [Op.in]: subtreeIds } }, transaction })
            : 0;

        /** deleted explicitly rather than leaning on the ON DELETE CASCADE, so the
         *  subtree goes even if the FK is ever relaxed */
        await Category.destroy({ where: { id: { [Op.in]: subtreeIds } }, transaction });

        await transaction.commit();
        return res.status(200).json({
            success: true,
            code: 200,
            message: "Deleted Successfully.",
            data: {
                deletedCategoryIds: subtreeIds,
                deletedCategories: subtreeIds.length,
                deletedSubcategories: subtreeIds.length - 1,
                removedProductTags,
                removedNodeAssignments,
            },
        });

    } catch (error) {
        await transaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

const updateCategory = asyncHandler(async (req, res) => {
    const { Category } = req.dbModels;
    const transaction = await req.dbObject.transaction();
    try {
        const { id = "", name = "", description, status, parent_id } = req.body;

        const categoryId = toPositiveInt(id);
        if (!categoryId) {
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Id must required." });
        }

        const category = await Category.findByPk(categoryId, { transaction });
        if (!category) {
            await transaction.rollback();
            return res.status(404).json({ success: false, code: 404, message: "Category not found!!!" });
        }

        const updateDetails = {};
        let effectiveParentId = category.parent_id;

        /** parent_id is only touched when it was actually sent; 0 / "" / null clears it */
        if (parent_id !== undefined) {
            if (isClearParent(parent_id)) {
                effectiveParentId = null;
            } else {
                const parentId = toPositiveInt(parent_id);
                if (!parentId) {
                    await transaction.rollback();
                    return res.status(400).json({ success: false, code: 400, message: "Invalid parent id!!!" });
                }
                if (parentId === categoryId) {
                    await transaction.rollback();
                    return res.status(400).json({ success: false, code: 400, message: "A category cannot be its own parent!!!" });
                }

                const parent = await Category.findByPk(parentId, { transaction });
                if (!parent) {
                    await transaction.rollback();
                    return res.status(404).json({ success: false, code: 404, message: `Parent id not found!!!` });
                }
                if (await wouldCreateCycle(Category, categoryId, parent.parent_id, transaction)) {
                    await transaction.rollback();
                    return res.status(400).json({ success: false, code: 400, message: `${category.name} cannot be moved under its own subcategory!!!` });
                }

                effectiveParentId = parentId;
            }
            updateDetails.parent_id = effectiveParentId;
        }

        const newName = String(name ?? "").trim();
        if (newName) updateDetails.name = newName;

        if (description !== undefined) updateDetails.description = description ? String(description).trim() : null;

        /** status false must be accepted, so truthiness cannot be the test */
        if (status !== undefined && status !== null && status !== "") {
            updateDetails.status = toBoolean(status, Boolean(category.status));
        }

        if (updateDetails.name || updateDetails.parent_id !== undefined) {
            const duplicate = await Category.findOne({
                where: {
                    name: { [Op.iLike]: updateDetails.name ?? category.name },
                    parent_id: effectiveParentId,
                    id: { [Op.ne]: categoryId },
                },
                transaction,
            });
            if (duplicate) {
                await transaction.rollback();
                return res.status(409).json({
                    success: false,
                    code: 409,
                    message: `Category ${updateDetails.name ?? category.name} is already exists!!!`
                });
            }
        }

        await category.update(updateDetails, { transaction });

        await transaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Updated Successfully.", data: category });

    } catch (error) {
        await transaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

export { createCategory, allCategoryList, deleteCategory, updateCategory };
