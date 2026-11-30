import { DataTypes } from 'sequelize';

/** Migration: dropIcRequisitionTitle — the trading requisition form no longer has a
 *  Title field, so the root copy of the column goes too (see the tenant-side
 *  dropRequisitionTitle).
 *
 * This DROPS DATA: every saved trading requisition title goes with the column. `down`
 * puts the column back, but the titles it held cannot be recovered.
 */

export async function up({ context: queryInterface }) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
        await queryInterface.removeColumn('IntercompanyRequisitions', 'title', { transaction });

        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

export async function down({ context: queryInterface }) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
        /** the column comes back empty — the titles themselves are gone */
        await queryInterface.addColumn('IntercompanyRequisitions', 'title', {
            type: DataTypes.STRING,
            allowNull: true,
        }, { transaction });

        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}
