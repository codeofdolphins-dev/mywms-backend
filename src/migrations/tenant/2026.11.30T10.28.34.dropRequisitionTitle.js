import { DataTypes } from 'sequelize';

/** Migration: dropRequisitionTitle — the requisition form no longer has a Title field.
 *
 * This DROPS DATA: every saved requisition title goes with the column. `down` puts the
 * column back, but the titles it held cannot be recovered.
 */

export async function up({ context: queryInterface }) {
    const transaction = await queryInterface.sequelize.transaction();

    try {
        await queryInterface.removeColumn('Requisitions', 'title', { transaction });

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
        await queryInterface.addColumn('Requisitions', 'title', {
            type: DataTypes.STRING,
            allowNull: true,
        }, { transaction });

        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}
