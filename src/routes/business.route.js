import { Router } from "express";
import { verifyPermission } from '../middlewares/permission.middleware.js';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { allMfgNodes, allRegisteredNodes, deleteNode, registeredNodeCountByType, registeredNodesOfTenant, tenantBusinessNodeList } from "../controllers/businessNode.controller.js";
import { defineDbObject } from "../middlewares/defineDBObject.middleware.js";
import { defineUserScope } from "../middlewares/defineUserScope.middleware.js";

const router = Router();


router.use(defineUserScope, defineDbObject, verifyJWT);

router.route("/node-list").get(verifyPermission("business-node:read"), tenantBusinessNodeList);
router.route("/registered-node-list").get(verifyPermission("registered-node:read"), allRegisteredNodes);
router.route("/registered-node-list/:tenant_code").get(registeredNodesOfTenant);
router.route("/registered-node-count").get(registeredNodeCountByType);
router.route("/manufacturing-node-list").get(allMfgNodes);

router.route("/delete/:id").delete(verifyPermission("location:delete"), deleteNode);
// router.route("/nodes").get(allNodes);

export default router;