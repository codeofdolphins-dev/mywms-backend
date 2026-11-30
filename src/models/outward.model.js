import { DataTypes } from "sequelize";

function Outward(sequelize) {
    return sequelize.define("Outward", {
        outward_no: {
            type: DataTypes.STRING,
            allowNull: true,
            unique: true
        },
        // Link to the associated Sales Order when type is external
        sales_order_id: {
            type: DataTypes.INTEGER,
            allowNull: true,
        },

        // Link to the associated Purchase Requisition when type is internal
        pr_no: {
            type: DataTypes.STRING,
            allowNull: true,
        },


        // Internal Node ID of the company/location selling the goods
        seller_business_node_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        // FG Store ID who selling the goods
        store_id: {
            type: DataTypes.INTEGER,
            allowNull: true,
        },
        // this will may target any node(internal) or vendor(external)
        buyer_business_node_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        type: {
            type: DataTypes.ENUM("internal", "external"),
            defaultValue: "internal"
        },


        // User assigned to pick the items
        picker_id: {
            type: DataTypes.INTEGER,
            allowNull: true
        },
        priority: {
            type: DataTypes.ENUM("low", "normal", "high", "urgent"),
            defaultValue: "normal"
        },
        status: {
            type: DataTypes.ENUM("pending", "picking", "picked", "cancelled", "dispatched", "return"),
            defaultValue: "pending"
        },
        required_by: {
            type: DataTypes.DATEONLY,
            allowNull: true
        },
        dispatch_date: {
            type: DataTypes.DATEONLY,
            allowNull: true
        },
        invoice_no: {
            type: DataTypes.STRING,
            allowNull: true
        },
        total_price: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
            defaultValue: 0
        },
        vehicle_no: {
            type: DataTypes.STRING,
            allowNull: true
        },
        tpass_no: {
            type: DataTypes.STRING,
            allowNull: true
        },
        meta: {
            type: DataTypes.JSONB,
            allowNull: true,
            defaultValue: {}
        },
        note: {
            type: DataTypes.TEXT,
            allowNull: true
        },
    });
}
export default Outward;
