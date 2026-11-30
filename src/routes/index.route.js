import { Router } from "express";

import authApi from "./auth.route.js";
import roleApi from "./role.route.js";
import permissionApi from "./permission.route.js";
import locationApi from "./location.route.js";
import managePermissionApi from "./managePermission.route.js";
import userApi from "./user.route.js";
import superAdminApi from "./superAdmin.route.js";
import requisitionApi from "./requisition.route.js";
import hsnApi from "./hsn.route.js";
import productApi from "./product.route.js";
import categoryApi from "./category.route.js";
import quotationApi from "./quotation.route.js";
import purchaseOrderApi from "./purchasOrder.route.js";
import invoiceApi from "./invoice.route.js";
import bomApi from "./bom.route.js";
import brandApi from "./brand.route.js";
import unitApi from "./unit.route.js";
import supplierApi from "./supplier.route.js";
import businessApi from "./business.route.js";
import packageTypeApi from "./packageType.route.js";
import inwardApi from "./inward.route.js";
import vendorApi from "./vendor.route.js";
import requisitionCategoryApi from "./requisitionCategory.route.js";
import rfqApi from "./rfq.route.js";
import storeApi from "./store.route.js";
import indentApi from "./indent.route.js";
import salesOrderApi from "./salesOrder.route.js";
import outwardApi from "./outward.route.js";
import downloadApi from "../download/routes/index.route.js";
import batchApi from "./batch.route.js";
import adminApi from "./admin.route.js";
import transferOrderApi from "./transferOrder.route.js";
import productionOrderApi from "./productionOrder.route.js";
import productionReceiptApi from "./productionReceipt.route.js";
import inventoryApi from "./inventory.route.js";
import directTransferApi from "./directTransfer.route.js";
import costHeadApi from "./costCategory.route.js";
import costCenterApi from "./costCenter.route.js";
import connectionApi from "./connection.route.js";

import { defineDbObject } from "../middlewares/defineDBObject.middleware.js";
import { defineUserScope } from "../middlewares/defineUserScope.middleware.js";

const router = Router();

router.use("/auth", authApi);
router.use("/location", locationApi);
router.use("/user", userApi);
router.use("/product", productApi);
router.use("/brand", brandApi);
router.use("/super-admin", superAdminApi);
router.use("/admin", adminApi);
router.use("/business", businessApi);
router.use("/vendor", vendorApi);
router.use("/rfq", rfqApi);
router.use("/cost-center", costCenterApi);

router.use(defineUserScope, defineDbObject);
router.use("/download", downloadApi);

router.use("/role", roleApi);
router.use("/permission", permissionApi);
router.use("/manage-permission", managePermissionApi);
router.use("/requisition", requisitionApi);
router.use("/requisition-category", requisitionCategoryApi);
router.use("/hsn", hsnApi);
router.use("/category", categoryApi);
router.use("/quotation", quotationApi);
router.use("/purchase-order", purchaseOrderApi);
router.use("/supplier", supplierApi);
router.use("/invoice", invoiceApi);
router.use("/bom", bomApi);
router.use("/unit", unitApi);
router.use("/package-type", packageTypeApi);
router.use("/inward", inwardApi);
router.use("/store", storeApi);
router.use("/indent", indentApi);
router.use("/sales-order", salesOrderApi);
router.use("/outward", outwardApi);
router.use("/batch", batchApi);
router.use("/transfer-order", transferOrderApi);
router.use("/production-order", productionOrderApi);
router.use("/production-receipt", productionReceiptApi);
router.use("/inventory", inventoryApi);
router.use("/direct-transfer", directTransferApi);
router.use("/cost-head", costHeadApi);

router.use("/connection", connectionApi);



export default router;