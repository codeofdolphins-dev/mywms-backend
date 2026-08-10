import { DataTypes } from "sequelize";

function BpoIndent(sequelize) {
    return sequelize.define("BpoIndent", {
        indent_no: {
            type: DataTypes.STRING,
            allowNull: true,
            unique: true
        },
        bpo_id: {
            type: DataTypes.INTEGER,
            allowNull: false // Links to BlanketOrders
        },
        connection_id: {         // carries both parties — Connection.buyer_tenant / vendor_tenant
            type: DataTypes.INTEGER,
            allowNull: false
        },
        // --- The Crucial Links ---
        buyer_po_id: {
            type: DataTypes.INTEGER,
            allowNull: true // Populated after the local PO is created
        },
        supplier_so_id: {       // supplier & vendor both share same meaning here
            type: DataTypes.INTEGER,
            allowNull: true // Populated after the local SO is created
        },
        status: {
            type: DataTypes.ENUM("draft", "confirmed", "fulfilled", "cancelled"),
            defaultValue: "confirmed"
        },
        created_by: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        grand_total: {
            type: DataTypes.DECIMAL(18, 2),
            allowNull: false
        }
    });
}
export default BpoIndent;