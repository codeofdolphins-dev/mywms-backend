import dotenv from "dotenv";
dotenv.config();

import { Sequelize } from "sequelize";
import pg from "pg";
import { LRUCache } from "lru-cache";
import { defineRootModels, defineTenantModels } from "../models/index.model.js";

import {
    defineRootAssociations,
    defineTenantAssociations,
} from "../models/association.js";
import { permissions, roles } from "../../public/dataset.js";
import { dataSeederTenant } from "../helper/seeder.js";
import { getTenantMigrator } from "./migrator.js";

let rootCache = null;

// ----------------------
// 🔹 LRU Cache Setup
// ----------------------
const tenantCache = new LRUCache({
    max: 100, // keep max 100 tenants
    ttl: 1000 * 60 * 60, // 1 hour TTL
    dispose: async (value, key) => {
        console.log(`⏳ Closing tenant connection: ${key}`);
        try {
            await value.sequelize.close();
        } catch (err) {
            console.error(`Error closing connection for ${key}`, err);
        }
    },
});

// ----------------------
// 🔹 Root Database
// ----------------------
export async function rootDB() {
    if (rootCache) {
        console.log("👑 💾 connection catched...");
        return rootCache;
    }

    // ############### postgresql conection ###############
    const rootSequelize = new Sequelize("mywms", process.env.PG_DB_USER, process.env.PG_DB_PASSWORD, {
        host: process.env.PG_DB_HOST,
        port: process.env.PG_DB_PORT,
        dialect: "postgres",
        logging: console.log,
    });


    const models = defineRootModels(rootSequelize);
    defineRootAssociations(models);

    rootCache = { rootSequelize, models };

    return rootCache;
}

// ----------------------
// 🔹 Create Tenant DB
// ----------------------
export async function generateDatabase(dbName) {
    try {
        const client = new pg.Client({
            user: process.env.PG_DB_USER,
            password: process.env.PG_DB_PASSWORD,
            host: process.env.PG_DB_HOST,
            port: process.env.PG_DB_PORT,
            database: "mywms",
        });
        await client.connect();

        const result = await client.query(
            `SELECT 1 FROM pg_database WHERE datname='${dbName}'`
        );

        if (result.rowCount === 0) {
            await client.query(`CREATE DATABASE "${dbName}"`);
            console.log(`👷 ✅ Created database: ${dbName}`);
        }
        await client.end();

        const { sequelize, models } = await getTenantConnection(dbName);

        // await sequelize.sync();

        const tenantMigrator = getTenantMigrator(sequelize);
        await tenantMigrator.up();

        console.log("👷 💾 Start data seeding...");
        await dataSeederTenant(models)
        // await models.Permission.bulkCreate(permissions);
        // await models.Role.bulkCreate(roles);
        console.log("👷 ✅ Data seeded Successfully.");
    } catch (error) {
        console.log("👷 ❌ error from service:");
        console.log("👷 ❌ ROLLBACK...");
        await deleteTenantDatabase(dbName);
        throw error;
    }
}

const pendingConnections = new Map();

// ----------------------
// 🔹 Get Tenant Connection (with LRU cache)
// ----------------------
export async function getTenantConnection(dbName) {
    if (!dbName) throw new Error("Tenant db name is required!!!");

    // 1. Check cache
    const cachedTanent = tenantCache.get(dbName);
    if (cachedTanent) {
        console.log("Cache hit for tenant:", dbName);
        return cachedTanent;
    }

    // 2. Check if connection is already in progress
    if (pendingConnections.has(dbName)) {
        console.log("Waiting for pending connection to complete for tenant:", dbName);
        return pendingConnections.get(dbName);
    }

    // 3. Create connection promise
    const connectionPromise = (async () => {
        try {
            // Verify DB exists
            const isDBExist = await checkDBExists(dbName);
            if (!isDBExist) throw new Error(`Database ${dbName} does not exist!!!!`);

            // Create Sequelize instance
            const sequelize = new Sequelize(
                dbName,
                process.env.PG_DB_USER,
                process.env.PG_DB_PASSWORD,
                {
                    host: process.env.PG_DB_HOST,
                    port: process.env.PG_DB_PORT,
                    dialect: "postgres",
                    pool: { min: 1, max: 5 },
                    logging: console.log,
                }
            );

            // Define models + associations
            const models = defineTenantModels(sequelize);
            defineTenantAssociations(models);

            const tenant = { sequelize, models };
            tenantCache.set(dbName, tenant);
            return tenant;
        } finally {
            // Always clean up pending map
            pendingConnections.delete(dbName);
        }
    })();

    pendingConnections.set(dbName, connectionPromise);
    return connectionPromise;
}

// ----------------------
// 🔻 Delete Tenant Database
// ----------------------
export async function deleteTenantDatabase(dbName) {
    if (!dbName) throw new Error("Tenant database name is required!!!");

    try {
        const client = new pg.Client({
            user: process.env.PG_DB_USER,
            password: process.env.PG_DB_PASSWORD,
            host: process.env.PG_DB_HOST,
            port: process.env.PG_DB_PORT,
            database: "mywms", // connect to root DB
        });

        await client.connect();

        // Check if DB exists
        const result = await client.query(
            `SELECT 1 FROM pg_database WHERE datname='${dbName}'`
        );

        if (result.rowCount === 0) {
            await client.end();
            console.warn(`⚠️ Database "${dbName}" does not exist (may have already been deleted).`);
            return;
        }

        console.log(`🛑 Terminating active connections to "${dbName}"...`);
        await client.query(`
            SELECT pg_terminate_backend(pid)
            FROM pg_stat_activity
            WHERE datname = '${dbName}' AND pid <> pg_backend_pid();
        `);

        console.log(`🗑️  Dropping database: ${dbName}`);
        await client.query(`DROP DATABASE "${dbName}"`);

        await client.end();

        // Clean up the cache if the DB was cached
        if (tenantCache.has(dbName)) {
            const tenant = tenantCache.get(dbName);
            await tenant?.sequelize?.close();
            tenantCache.delete(dbName);
            console.log(`🧹 Removed "${dbName}" from cache`);
        }

        console.log(`✅ Successfully deleted database: ${dbName}`);
    } catch (error) {
        console.error(`❌ Error deleting database "${dbName}"`, error);
        throw error;
    }
}

// ----------------------
// 🔹 Helper: check if DB exists
// ----------------------
const checkDBExists = async (dbname) => {
    try {
        const client = new pg.Client({
            user: process.env.PG_DB_USER,
            password: process.env.PG_DB_PASSWORD,
            host: process.env.PG_DB_HOST,
            port: process.env.PG_DB_PORT,
            database: "mywms",
        });
        await client.connect();

        const result = await client.query(
            `SELECT 1 FROM pg_database WHERE datname='${dbname}'`
        );

        await client.end();
        return result.rowCount !== 0;
    } catch (error) {
        console.log("error from db helper method from service!!!");
        throw error;
    }
};
