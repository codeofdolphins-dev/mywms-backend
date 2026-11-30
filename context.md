# MYWMS Backend — Project Context

> Orientation document for anyone (human or AI) picking up this codebase.
> `CLAUDE.md` holds the short working rules; this file holds the bigger picture.
> `docs/DATABASE_ERD.md` holds the authoritative table-level ER diagrams.

---

## 1. What this is

A multi-tenant **ERP / WMS backend** for manufacturing and trading companies. It covers five
operational domains plus one cross-company domain:

| Domain | Covers |
|---|---|
| Procurement | Requisition → Quotation → Purchase Order → GRN (inward) |
| Inventory | Batches, stock ledger, transfer orders, direct transfers, opening stock |
| Production | BOM, Production Order, Production Receipt, material issue |
| Sales | Sales Order → Outward (pick/dispatch) → Invoice |
| Organisation | Business nodes (warehouses/plants/partners), stores, users, roles, permissions |
| **Inter-company trade** | RFQ → RFQ Quotation → Blanket Order → BPO Indent, inter-company requisitions, product mapping — these span *two tenant companies* and live in the root DB |

The distinguishing feature is the last row: one company can transact with another company that is
*also* a tenant of this system. A single HTTP request can therefore write to **three databases**
(seller tenant, root, buyer tenant).

**Stack:** Node.js (ES modules) · Express 5 · Sequelize 6 · PostgreSQL · Umzug migrations ·
Puppeteer + EJS (PDF) · exceljs (Excel) · node-cron · JWT auth.

There is **no test suite, no linter, and no build step.** Verification is manual.

---

## 2. Running it

```bash
npm run dev          # nodemon src/index.js — runs pending ROOT migrations + seeds on boot
npm start            # node src/index.js
npm run migrate      # migrate root DB, then every tenant DB listed in root TenantsName
npm run migration:create -- <root|tenant> <name>   # scaffold src/migrations/<type>/<timestamp>.<name>.js
```

Boot sequence (`src/index.js` → `src/db/connection.js`): connect root DB → run pending **root**
migrations via Umzug → seed roles/permissions/node-types/geography if the `Role` table is empty →
`app.listen` → `initSchedule()` starts cron jobs. Default port 4000.

Env vars are listed in `.env.sample`: `PG_DB_HOST/USER/PASSWORD/PORT`, `TOKEN_SECRET`,
`TOKEN_EXPIRY`, `PORT`, `CORS_ORIGIN`, `SALTROUNDS`, `SESSION_SECRET`. **`SUPER_ADMIN_EMAIL` is
read at runtime (`defineUserScope.middleware.js`) but is missing from `.env.sample`** — it must be
set in `.env`.

---

## 3. Database topology — database-per-tenant

```
PostgreSQL instance
├── mywms                      ← ROOT DB (always this name)
│     • tenant registry: TenantsName, Tenant (one row per user email → tenant DB)
│     • cross-company docs: RFQ, RfqQuotation (+Revisions), BlanketOrder, BpoIndent
│     • Connection (buyer/vendor tenant pair), ProductMapping
│     • IntercompanyRequisition (+Items)
│     • shared masters: State, District, BusinessNodeType, TenantBusinessFlowMaster
│     • Role / Permission / User also exist here (super-admin scope)
│
├── tenant_<email-local-part>  ← one per company, created at signup
├── tenant_<...>                 • everything operational (54 tables)
└── ...
```

- Tenant DBs are created by `src/middlewares/tenantRegister.middleware.js` → `generateDatabase()`
  in `src/db/tenantMenager.service.js`: `CREATE DATABASE`, run **tenant** migrations, seed
  roles/permissions. On any failure it drops the database (rollback).
- Connections come from `src/db/tenantMenager.service.js`:
  - `rootDB()` — module-level singleton.
  - `getTenantConnection(dbName)` — LRU cache, max 100 tenants, 1h TTL, pool 1–5, plus a
    `pendingConnections` map so concurrent requests for a cold tenant share one connect promise.
  - `deleteTenantDatabase(dbName)` — terminates backends, drops the DB, evicts the cache.
- `src/models/index.model.js` is the **registry**: `defineRootModels()` vs `defineTenantModels()`.
  A few models (`Role`, `Permission`, `User`, `BusinessNodeType`) are defined in *both*.
- `src/models/association.js` (~2100 lines) holds every association, split into
  `defineRootAssociations()` (lines 1–462) and `defineTenantAssociations()` (463+).

> **A model file is invisible until it is registered in the right `define*Models()` function and
> given associations in the matching `define*Associations()` function.** Several model files are
> dormant for exactly this reason (see §9).

### Schema changes

Schema is owned **only** by Umzug migrations — `sequelize.sync()` is never used in the live path.
Currently 10 root migrations and 22 tenant migrations, named `YYYY.MM.DDTHH.mm.ss.<name>.js`.

A schema change = **edit the model definition *and* add a migration of the matching type.** Use
`npm run migration:create`, and follow the existing transaction-wrapped `up`/`down` template. The
server auto-migrates the root DB on boot only; tenant DBs are migrated by `npm run migrate` (or at
creation, for a brand-new tenant).

Seed data lives in `public/dataset.js` (`states`, `districts`, `roles`, `businessNodeTypes`,
`permissions`) and is applied by `src/helper/seeder.js` **only into empty tables**.

---

## 4. Request pipeline

```
express.json / urlencoded / cookieParser / cors / session   (src/app.js)
  └── /api  →  src/routes/index.route.js
                ├── routers mounted BEFORE the global scope middleware
                │     auth, location, user, product, brand, super-admin, admin,
                │     business, vendor, rfq, cost-center   ← these attach scope/DB themselves
                ├── router.use(defineUserScope, defineDbObject)
                └── everything else (role, permission, requisition, quotation,
                      purchase-order, inward, outward, store, indent, sales-order,
                      batch, inventory, transfer-order, production-order,
                      direct-transfer, connection, download, …)
```

1. **`defineUserScope`** — if the `x-tenant-id` header is absent, resolves the tenant from
   `req.body.email` through the root `Tenant` → `TenantsName` join (this is the login path).
   `SUPER_ADMIN_EMAIL` and a tenant named `mywms` both set `req.scope = "root"`.
2. **`defineDbObject`** — sets `req.dbObject` (Sequelize instance) and `req.dbModels` for the tenant
   in `x-tenant-id`; `mywms` or `req.scope === "root"` → root DB.
3. **`verifyJWT`** — verifies the token **and** requires it to equal the `accessToken` column stored
   on the user row, so only one session per user is valid at a time. Sets `req.user`, `req.isAdmin`,
   `req.role`, and `req.activeNode` — which is set **only when the user belongs to exactly one
   business node**; with several nodes it is `null` and the frontend must pick one.
4. **`verifyPermission("<resource>:<action>")`** — strings come from the catalog in
   `public/dataset.js`; matching is an exact string compare (no wildcards, no trimming). Bypassed by
   `user.is_owner`, by `req.isAdmin`, and by **any role with `is_default: true`** — and every seeded
   role is `is_default: true`, so permission checks only bite for custom roles.

**Middleware order is attached inconsistently** — check the specific router before adding a route.
Multipart routes must run multer (`upload` / `uploadMemory` from `multer.middleware.js`) *before*
`defineUserScope`, because `req.body.email` is not parsed until multer has run. Uploads land in
`public/user/<tenant>/` (named `Date.now() + ext`) and are served from `/assets`.

---

## 5. Code map

```
src/
├── index.js / app.js              entrypoint; express setup, CORS, session, /assets, /test, /hash
├── routes/                        38 routers, one per resource; attach JWT + permission per route
├── controllers/                   35 tenant-scoped controllers (~14k LOC)
│   └── central/                   controllers whose primary data is in the ROOT DB:
│                                  rfq, rfqQuotation, blanketOrder, indent, interCompReq, connection
├── services/                      cross-DB and multi-step write logic (see §8)
├── middlewares/                   scope, DB binding, JWT, permission, multer, tenantRegister
├── models/                        tenant models (flat) + main/ (root models) + businessModels/
│   ├── index.model.js             THE registry — defineRootModels / defineTenantModels
│   └── association.js             ALL associations, root half + tenant half
├── migrations/root|tenant/        Umzug migrations — the only source of schema truth
├── db/                            connection.js (boot), migrator.js (Umzug factories),
│                                  tenantMenager.service.js (rootDB / getTenantConnection / CREATE / DROP)
├── helper/                        generate.js (document numbers), seeder.js, logWritter.js, helper.js
├── utils/                         asyncHandler, getUserContext, pdf.service, handelImage, renderPage
├── download/                      /api/download → pdf/ (EJS + Puppeteer) and excel/ (exceljs)
│   └── templates/                 bpo-agreement, outward-invoice, proforma-invoice, quotation,
│                                  requisition, trading-invoice
├── jobs/                          node-cron; schedules.js + workers/rfqExpiry.worker.js
├── reports/                       routers for requisition + proforma-invoice reports — NOT MOUNTED
└── scripts/                       create-migration.js, migrate-all-tenants.js
public/
├── dataset.js                     seed data + the master permission catalog
└── user/<tenant>/                 uploaded files, served at /assets
docs/DATABASE_ERD.md               full ER diagrams, cross-DB reference table, naming quirks
```

Cron: one job today — RFQ expiry, `0 0 * * *` (daily midnight), logging to `./cron.log` via
`logWritter`.

---

## 6. Controller & service conventions

- Handlers are wrapped in `asyncHandler` and additionally use an inner `try/catch` that returns a
  500 JSON body — so thrown errors rarely reach an error-handling middleware.
- Models always come from `req.dbModels`, never from a direct import.
- Response envelope: `{ success, code, message, data? }`.
  List endpoints take `page` / `limit` query params. **The pagination key is inconsistent**: some
  controllers return `meta: {...}` and roughly as many return `pagination: {...}`, both with
  `{ totalItems, totalPages, currentPage, limit }`. Match the controller you are editing, and check
  what the frontend expects for that endpoint.
- Writes open a transaction with `req.dbObject.transaction()` and call `rollback()` explicitly before
  **every** early return.
- Root-DB data is reached from a tenant-scoped controller by calling `rootDB()` directly — *not*
  through `req.dbModels`.
- `getUserContext(req)` (`src/utils/getUserContext.js`) returns the user with roles, flattened
  permissions (`"all access"` for owner/company/admin), the resolved `activeNode`, and that node's
  assigned store. List controllers commonly scope queries by `activeNode.id` and
  `activeNode.store.id` unless `?isAdmin=true` is passed.
- Document numbers come from `generateNo(prefix, suffixId)` / `generateBatch(prefix, id)` in
  `src/helper/generate.js`.
- List filters use `Op.iLike` for text and accept comma-separated `status` values, so one UI tab can
  group several statuses.

---

## 7. Business structure inside a tenant

- A tenant is a **tree of `BusinessNode`s** — warehouses, manufacturing units, partners — typed by
  `BusinessNodeType` codes `L-101`…`L-114` (categories: `manufacturing`, `warehouse`, `partner`,
  `retail`) and ordered per tenant by `TenantBusinessFlow`.
- Users attach to nodes through `NodeUser`, which carries `isNodeAdmin`, `department`, `store_id`.
- **Stores are `ManufacturingUnit` rows** (`rm` / `fg` / `production`). That is what every `store_id`
  column points at. The separate, thinner `Store` table is newer and linked only to `BusinessNode` —
  do not confuse the two.
- Stock lives in `Batch` rows; movements in `NodeStockLedger` / `NodeStockLedgerItem`.
- Seeded roles: `system`, `owner`, `company`, `admin`, `purchase`, `sales`, `store_rm`, `store_wip`,
  `store_fg`, `warehouse` — all `is_default: true`.

### Key status enums

| Document | Statuses |
|---|---|
| Requisition | `pending`, `quoted`, `po_created`, `cancelled`, `closed`, `bpo_created`, `assign`, `dispatched` |
| PurchasOrder | `draft`, `sent_to_supplier`, `waiting_for_poi`, `poi_received`, `approved`, `picking_in_progress`, `closed`, `cancelled` |
| SalesOrder | `draft`, `waiting_for_approval`, `approved`, `assign_fg`, `closed`, `cancelled` |
| Outward | `pending`, `picking`, `picked`, `cancelled`, `dispatched`, `return` |
| GRN | `draft`, `accepted`, `cancelled`, `return`, `transit`, `report` (types: `purchase`, `transfer`, `return`) |
| Batch | `active`, `quarantine`, `expired`, `consumed` (sources: `opening_stock`, `grn`, `transfer`, `others`, `production`) |
| TransferOrder | `draft`, `requested`, `dispatched`, `received`, `returns`, `cancelled` |
| DirectTransfer | `draft`, `send`, `accepted`, `return`, `cancelled` |
| ProductionOrder | `draft`, `planned`, `in_progress`, `completed`, `cancelled` |

Requisition / PO / SO / Outward all carry a `type` of `internal` | `external` (PO and SO also
`bpo_release`), which selects which of the flows below runs.

---

## 8. Cross-tenant flows — the riskiest part of the codebase

Document flow end to end:

```
BUYER tenant                 ROOT (mywms)                     SELLER tenant
Requisition ──internal──► Quotation ──► PurchasOrder
     └──external─────────► RFQ ──► RfqQuotation ──► BlanketOrder ──► BpoIndent
                                 BpoIndent.buyer_po_id ──► PurchasOrder (buyer)
                                 BpoIndent.supplier_so_id ─────────► SalesOrder
                                 IntercompanyRequisition ──────────► SalesOrder
                                                                     SalesOrder ──► Outward ──► Invoice
GRN ◄── goods arrive ──────────────────────────────────────────────── Outward
 └─► Batch ──► NodeStockLedger
ProductMapping translates SKUs between the two tenants (keyed by connection_id)
```

The services that cross the boundary:

| Service | Direction |
|---|---|
| `createGrn.service.js` — `createGrn_items_external` / `_trading` / `_internal` | seller outward → creates a GRN in the buyer tenant (status `transit`) |
| `createInvoice.service.js` | seller-side invoice for an outward |
| `updateOutwardFromInward.service.js` | buyer inward acceptance → updates the seller's outward |
| `indent.service.js` — `createVendor`, `createPO_PoItems`, `createSO_SOItems` | root indent → buyer PO + seller SO + vendor records |
| `updateStatus.service.js` — `updatePOStatus`, `updateSOStatus` | keeps the two tenants' documents in step |

**Critical caveats**

- Each database gets its **own transaction**. There is no distributed commit, so **commit order
  matters** and a partial failure can leave two tenants out of step.
- Cross-DB references (`buyer_tenant`, `vendor_tenant`, `source_po_no`, `central_indent_id`,
  `linked_business_node_id`, every `*_tenant` slug) are **not** enforced by any foreign key — they
  are validated in application code only. `docs/DATABASE_ERD.md` §5 lists every one of them.
- Product IDs are **not** shared between tenants; they are translated through the root
  `ProductMapping`, keyed by `connection_id`. Skipping that translation silently writes the wrong SKU.

---

## 9. Known rough edges

Things that surprise people. None of these are bugs to fix as a drive-by — just know them.

| Area | Detail |
|---|---|
| `src/reports/` | Three router files exist, but nothing imports them — the reports endpoints are **not reachable**. |
| `app.js` views dir | `app.set("views", src/views/pages)` but `src/views/` does not exist; `utils/renderPage.js` is imported in `app.js` and never called. |
| `/hash` endpoint | `app.js` exposes an unauthenticated bcrypt-hash endpoint (`/hash?w=…`). Dev convenience; should not ship to production. |
| `checkSession.web.middleware.js` | Present but referenced nowhere. |
| Dormant models | `purchaseInvoice.model.js`, `purchaseInvoiceItems.model.js`, `requestOrder.joinModel.js` are never imported; `brandProduct.joinModel.js` is imported but commented out (`Product.brand_id` is a plain FK instead). No tables exist for any of these. |
| `PurchasOrder` | Missing the "e" — in the model name, the `PurchasOrders` table, and every association alias. Keep the typo. |
| `buyer_tenant` / `vendor_tenant` | Marked "Depriciate name" in `connection.model.js`; they hold tenant slugs and the roles are not always literally buyer/vendor. |
| `supplier` vs `vendor` | Used interchangeably across models and services. |
| `demaged_qty` | `TransferOrderAllocation` spells it this way; sibling tables use `damage_qty` / `total_damage_qty`. |
| Denormalised strings | `RequisitionItem` and `IntercompanyRequisitionItems` keep `brand` / `category` / `sub_category` as free text; the matching `belongsTo` associations are commented out. |
| Sequelize logging | `logging: console.log` is on for both root and tenant connections — very chatty. |
| SQL interpolation | `tenantMenager.service.js` builds its `pg_database` / `CREATE DATABASE` / `DROP DATABASE` statements by string interpolation of `dbName`. `dbName` is derived server-side from the registry, but it is not parameterised. |
| Permission bypass | Every seeded role has `is_default: true`, which short-circuits `verifyPermission`. Only custom roles are actually gated. |
| Pagination key | `meta:` vs `pagination:` split roughly 50/50 across controllers (see §6). |
| Commented-out code | `app.js`, `index.js` and `db/connection.js` each keep a sizeable block of superseded `sync()`-era code. The live paths are the migration-based ones. |

---

## 10. Checklist for common changes

**Add a field to an existing table**
1. Edit the model in `src/models/` (or `main/` / `businessModels/`).
2. `npm run migration:create -- <root|tenant> addXyzColumn_table`, then fill in `up`/`down` inside
   the transaction template.
3. Root change → restart the server (it auto-migrates). Tenant change → `npm run migrate` to apply
   it to every registered tenant.

**Add a new table**
1. Create the model file. 2. Register it in the right `define*Models()` in `index.model.js`.
3. Add associations in the matching half of `association.js`. 4. Write the migration. 5. Migrate.

**Add an endpoint**
1. Controller in `src/controllers/` (or `central/` if its primary data is in the root DB), following
   §6. 2. Route file with `verifyJWT` + `verifyPermission("resource:action")`.
3. If the permission string is new, add it to the catalog in `public/dataset.js` — note it is only
   seeded into **empty** permission tables, so existing tenants need a migration or a manual insert.
4. Mount the router in `index.route.js`, deciding deliberately whether it goes **above** the global
   `defineUserScope, defineDbObject` line (and attaches them itself) or below it.
5. Multipart? Run multer before `defineUserScope`.

**Touch a cross-tenant flow** — re-read §8 first, map which DB each write lands in, and decide the
commit order explicitly.

---

## 11. Where to look next

- `docs/DATABASE_ERD.md` — per-domain ER diagrams, the cross-DB soft-reference table, the full table
  inventory (24 root / 54 tenant), dormant models, and naming quirks.
- `docs/database-erd.html` — the same content, rendered.
- `public/dataset.js` — the master permission catalog and all seed data.
- `all_roles.txt` — the role/permission checklist the catalog was built from.
