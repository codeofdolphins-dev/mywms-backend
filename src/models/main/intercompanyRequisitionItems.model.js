import { DataTypes } from "sequelize";

function IntercompanyRequisitionItems(sequelize) {
    return sequelize.define('IntercompanyRequisitionItems', {
        inter_comp_req_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        product_mapping_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
        },
        qty: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: false,
        },
        // reported by the buyer at inward — visible to both tenants
        total_damage_qty: {
            type: DataTypes.DECIMAL(10, 2),
            defaultValue: 0,
        },
        total_shortage_qty: {
            type: DataTypes.DECIMAL(10, 2),
            defaultValue: 0,
        },
        brand: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        category: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        sub_category: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        line_total_price: {
            type: DataTypes.DECIMAL(12, 2),
            allowNull: false,
            defaultValue: 0,
        }
    });
}

export default IntercompanyRequisitionItems;