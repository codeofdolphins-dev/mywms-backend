import { asyncHandler } from "../utils/asyncHandler.js";
import { deleteFile } from "../utils/handelImage.js";
import { parseCategoryIds, syncNodeCategories } from "../services/nodeCategory.service.js";


// Upsert (update or create) NodeDetails for a user's BusinessNode
export const upsertCompanyDetails = asyncHandler(async (req, res) => {
    const { User, BusinessNode, NodeDetails, NodeUser } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const dbName = req.headers["x-tenant-id"];
    const profile_image = req?.file?.filename || null;

    try {
        const { user_id = "", name = "", location = "", address = "", gst_no = "", license_no = "", desc = "", state = "", district = "", lat = "", long = "", businessNode_id = "" } = req.body;

        if ([user_id, name, location, address, state, district, gst_no, businessNode_id].some(i => i === "")) return res.status(400).json({ success: false, code: 400, message: "Required fields are missing!!!" });

        // Verify user exists
        const user = await User.findByPk(user_id, {
            attributes: ["id", "email", "name"],
        });
        if (!user) return res.status(404).json({ success: false, code: 404, message: "User not found!!!" });


        /** Update company name */
        if (name) await User.update({ company_name: name }, { where: {}, transaction });


        /** Find business node */
        const businessNode = await BusinessNode.findByPk(Number(businessNode_id));
        if (!businessNode) return res.status(404).json({ success: false, code: 404, message: "Business node record not found!!!" });

        businessNode.name = name;
        await businessNode.save({ transaction });

        /** Check if NodeDetails already exists for this BusinessNode */
        const nodeDetails = await NodeDetails.findOne({ where: { business_node_id: businessNode.id } });

        let isNewlyCreated = false;

        if (nodeDetails) {
            // Update the existing record with provided fields
            if (name) nodeDetails.name = name;
            if (location) nodeDetails.location = location;
            if (gst_no) nodeDetails.gst_no = gst_no;
            if (license_no) nodeDetails.license_no = license_no;
            if (desc) nodeDetails.desc = desc;
            if (profile_image) {
                if (nodeDetails.image) {
                    await deleteFile(nodeDetails.image);
                }
                nodeDetails.image = `${dbName}/${profile_image}`;
            }

            if (address) nodeDetails.address.address = address;
            if (state) nodeDetails.address.state = state;
            if (district) nodeDetails.address.district = district;
            if (lat) nodeDetails.address.lat = lat;
            if (long) nodeDetails.address.long = long;

            await nodeDetails.save({ transaction });

        } else {
            // Create a new NodeDetails record
            await NodeDetails.create({
                business_node_id: businessNode.id,
                name: name,
                location: location,
                address: {
                    address: address,
                    state: state,
                    district: district,
                    lat: lat,
                    long: long,
                },
                ...(profile_image && { image: `${dbName}/${profile_image}` }),
                gst_no: gst_no,
                license_no: license_no,
                desc: desc,
            }, { transaction });

            isNewlyCreated = true;
        }

        await transaction.commit();

        return res.status(isNewlyCreated ? 201 : 200).json({
            success: true,
            code: isNewlyCreated ? 201 : 200,
            message: isNewlyCreated ? "Details created successfully." : "Details updated successfully.",
        });

    } catch (error) {
        console.log(error);
        if (transaction) await transaction.rollback();
        if (profile_image) {
            await deleteFile(profile_image, dbName);
        }
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


export const registerBusinessNode = asyncHandler(async (req, res) => {
    const { BusinessNode, NodeDetails, TenantBusinessFlow } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const dbName = req.headers["x-tenant-id"];
    const profile_image = req?.file?.filename || null;
    try {
        let { full_name = "", location = "", address = "", state = "", district = "", pincode = "", node = "", gst_no = "", license_no = "", lat = "", long = "", desc = "", product_category_ids = "" } = req.body;

        if ([full_name, location, address, state, district, pincode, node].some(item => item === "")) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Required fields missing!!!" });
        }
        node = JSON.parse(node);
        state = JSON.parse(state);
        district = JSON.parse(district);

        /** optional: restrict which product categories this node may stock (empty = unrestricted) */
        const categoryIds = parseCategoryIds(product_category_ids);

        const tenantBusinessFlow = await TenantBusinessFlow.findOne({ where: { node_type_code: node.code }, transaction });
        if (!tenantBusinessFlow) {
            throw new Error("Invalid business node type code!!!");
        };

        /** create business node */
        const businessNode = await BusinessNode.create({
            name: `${node.name} - ${location}`,
            node_type_code: node.code,
            tenant_business_flow_id: tenantBusinessFlow.id,
        }, { transaction });

        /**create node details */
        const nodeDetails = await NodeDetails.create({
            name: full_name,
            business_node_id: businessNode.id,
            location,
            address: {
                address,
                state: state,
                district: district,
                pincode,
                ...((lat && long) ? { lat, long } : {})
            },
            gst_no,
            license_no,
            ...(profile_image && { image: `${dbName}/${profile_image}` }),
            desc
        }, { transaction });
        if (!nodeDetails) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "All fields are required!!!" });
        }

        await syncNodeCategories(req.dbModels, businessNode.id, categoryIds, transaction);

        await transaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Register Successfully." });

    } catch (error) {
        await transaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

export const updateBusinessNode = asyncHandler(async (req, res) => {
    const { BusinessNode, NodeDetails, TenantBusinessFlow } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const dbName = req.headers["x-tenant-id"];
    const profile_image = req?.file?.filename || null;
    try {
        const { id } = req.params;
        let { full_name = "", location = "", address = "", state = "", district = "", pincode = "", node = "", gst_no = "", license_no = "", lat = "", long = "", desc = "", product_category_ids = undefined } = req.body;

        if ([full_name, location, address, state, district, pincode, node].some(item => item === "")) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Required fields missing!!!" });
        }
        node = JSON.parse(node);
        state = JSON.parse(state);
        district = JSON.parse(district);

        // Find existing NodeDetails
        const nodeDetails = await NodeDetails.findByPk(Number(id), { transaction });
        if (!nodeDetails) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            return res.status(404).json({ success: false, code: 404, message: "Node details not found!!!" });
        }

        // Find corresponding BusinessNode
        const businessNode = await BusinessNode.findByPk(nodeDetails.business_node_id, { transaction });
        if (!businessNode) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            return res.status(404).json({ success: false, code: 404, message: "Business node not found!!!" });
        }

        const tenantBusinessFlow = await TenantBusinessFlow.findOne({ where: { node_type_code: node.code }, transaction });
        if (!tenantBusinessFlow) {
            throw new Error("Invalid business node type code!!!");
        }

        // Update business node
        businessNode.name = `${node.name} - ${location}`;
        businessNode.node_type_code = node.code;
        businessNode.tenant_business_flow_id = tenantBusinessFlow.id;
        await businessNode.save({ transaction });

        // Update node details
        nodeDetails.name = full_name;
        nodeDetails.location = location;
        nodeDetails.address = {
            address,
            state: state,
            district: district,
            pincode,
            ...((lat && long) ? { lat, long } : {})
        };
        nodeDetails.gst_no = gst_no;
        nodeDetails.license_no = license_no;
        nodeDetails.desc = desc;

        if (profile_image) {
            if (nodeDetails.image) {
                await deleteFile(nodeDetails.image, dbName);
            }
            nodeDetails.image = `${dbName}/${profile_image}`;
        }
        await nodeDetails.save({ transaction });

        /** only touch the restrictions when the field was sent, so existing clients are unaffected */
        if (product_category_ids !== undefined) {
            await syncNodeCategories(req.dbModels, businessNode.id, parseCategoryIds(product_category_ids), transaction);
        }

        await transaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Updated Successfully." });

    } catch (error) {
        await transaction.rollback();
        if (profile_image) await deleteFile(profile_image, dbName);
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});