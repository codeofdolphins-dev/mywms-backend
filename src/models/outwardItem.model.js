import { DataTypes } from "sequelize";

function OutwardItem(sequelize) {
    return sequelize.define("OutwardItem", {
        outward_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        sales_order_item_id: {
            type: DataTypes.INTEGER,
            allowNull: true
        },
        vendor_product_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        requested_qty: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: false,
            defaultValue: 0.00
        },
        dispatch_qty: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
            defaultValue: 0.00
        },
        total_shortage_qty: {
            type: DataTypes.DECIMAL(10, 2),
            defaultValue: 0
        },
        total_damage_qty: {
            type: DataTypes.DECIMAL(10, 2),
            defaultValue: 0
        },
        line_total_price: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
            defaultValue: 0.00
        }
    });
}
export default OutwardItem;
