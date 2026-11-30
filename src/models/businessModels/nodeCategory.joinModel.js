import { DataTypes } from "sequelize";

/**
 * NodeCategories — which product categories a business node is allowed to stock.
 *
 * A node with NO rows here is unrestricted (it may hold any product).
 * A node with rows here may only hold products tagged with one of those
 * categories, or with a descendant of one of them.
 *
 * Rows point at top-level `Category` entries (parent_id = null), e.g. IML / IMFL.
 */
function NodeCategories(sequelize) {
    return sequelize.define("NodeCategories", {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true
        },
        business_node_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        category_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        }
    }, {
        tableName: "NodeCategories",
        timestamps: true
    });
}

export default NodeCategories;
