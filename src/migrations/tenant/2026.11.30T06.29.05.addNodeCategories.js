import { DataTypes } from 'sequelize';

/** Migration: addNodeCategories — restrict which product categories a business node may stock.
 *
 * A node with no rows in NodeCategories stays unrestricted, so this migration is a pure
 * addition: every existing node keeps behaving exactly as it does today.
 */

export async function up({ context: queryInterface }) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
        await queryInterface.createTable('NodeCategories', {
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            business_node_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: "BusinessNodes", key: "id", },
                onDelete: "CASCADE",
                onUpdate: "CASCADE",
            },
            category_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: "Categories", key: "id", },
                onDelete: "CASCADE",
                onUpdate: "CASCADE",
            },
            createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, },
            updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, },
        }, { transaction })

        /** one row per (node, category) pair */
        await queryInterface.addIndex('NodeCategories', ['business_node_id', 'category_id'], {
            name: 'NodeCategories_business_node_id_category_id_uniq',
            unique: true,
            transaction,
        });

        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

export async function down({ context: queryInterface }) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
        await queryInterface.dropTable('NodeCategories', { transaction });

        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}
