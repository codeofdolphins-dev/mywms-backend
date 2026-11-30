import { asyncHandler } from "../utils/asyncHandler.js";
import { Op, Sequelize } from "sequelize";
import { getUserContext } from "../utils/getUserContext.js";

// GET
const currentUser = asyncHandler(async (req, res) => {
    try {
        const user = await getUserContext(req);
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User not found!!!" });

        return res.status(200).json({ success: true, code: 200, message: "Fetched Successfully.", data: user });

    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


const allUserList = asyncHandler(async (req, res) => {
    const { User, Role, Permission, BusinessNode, NodeDetails, BusinessNodeType } = req.dbModels;
    try {
        let { page = 1, limit = 10, id = "", text = "", type = "internal", node_id = "", noLimit = false } = req.query;
        page = parseInt(page);
        limit = parseInt(limit);
        const offset = (page - 1) * limit;

        noLimit = noLimit === "true" || noLimit === true;

        const user = await User.findAndCountAll({
            where: {
                is_owner: false,
                ...(id && { id }),
                ...(text ? {
                    [Op.or]: [
                        { email: { [Op.iLike]: `${text}%` } },
                        Sequelize.where(
                            Sequelize.json("name.full_name"),
                            { [Op.iLike]: `${text}%` }
                        ),
                        { phone_no: { [Op.iLike]: `${text}%` } },
                    ]
                } : {}),
                type
            },
            attributes: {
                exclude: ["password", "accessToken", "is_owner"]
            },
            include: [
                {
                    model: Role,
                    as: "roles",
                    attributes: ["role"],
                    through: { attributes: [] },
                    include: [
                        {
                            model: Permission,
                            as: "permissions",
                            attributes: ["permission"],
                            through: { attributes: [] }
                        }
                    ]
                },
                {
                    model: BusinessNode,
                    as: "userBusinessNode",
                    ...(node_id ? { where: { id: Number(node_id) }, required: true } : {}),
                    through: {
                        attributes: ["isNodeAdmin", "department"]
                    },
                    include: [
                        {
                            model: NodeDetails,
                            as: "nodeDetails",
                        },
                        {
                            model: BusinessNodeType,
                            as: "type",
                        },
                    ]
                },
            ],
            ...(noLimit ? {} : { limit, offset }),
            distinct: true,
            order: [["createdAt", "ASC"]],
        });
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User not found!!!" });

        const totalItems = user.count;
        const totalPages = Math.ceil(totalItems / limit);

        return res.status(200).json({
            success: true,
            code: 200,
            message: "Fetched Successfully.",
            data: id ? user.rows[0] : user.rows,
            meta: {
                totalItems,
                totalPages,
                currentPage: page,
                limit
            }
        });

    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

const userCountByNode = asyncHandler(async (req, res) => {
    const { User, BusinessNode } = req.dbModels;
    try {
        const counts = await User.findAll({
            attributes: [
                [Sequelize.col("userBusinessNode.id"), "node_id"],
                [Sequelize.fn("COUNT", Sequelize.col("User.id")), "count"]
            ],
            where: { is_owner: false, type: "internal" },
            include: [
                {
                    model: BusinessNode,
                    as: "userBusinessNode",
                    attributes: [],
                    through: { attributes: [] },
                    required: true
                }
            ],
            group: ["userBusinessNode.id"],
            raw: true
        });

        return res.status(200).json({
            success: true,
            code: 200,
            message: "Counts fetched successfully.",
            data: counts
        });

    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

const warehouseEmployeeList = asyncHandler(async (req, res) => {
    const { User, IndividualDetails } = req.dbModels;
    try {
        const { warehouse_id = "" } = req.query;
        if (!warehouse_id) return res.status(400).json({ success: false, code: 400, message: "Warehouse id must required!!!" });

        const user = await User.findAll({
            where: { warehouse_id },
            attributes: ["id", "email", "createdAt", "updatedAt"],
            include: [
                {
                    model: IndividualDetails,
                    as: "individualDetails"
                }
            ]
        });
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User not found!!!" });

        return res.status(200).json({ success: true, code: 200, message: "Fetched Successfully.", data: plainUser });

    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

// PUT
const updateEmployeeDetails = asyncHandler(async (req, res) => {
    const { IndividualDetails } = req.dbModels;
    try {
        const { individualDetails } = req.user || null;
        const { full_name = "", phone = "", address = "", state_id = "", district_id = "", pincode = "" } = req.body;
        const profile_image = req?.file?.filename || null;

        let updateDetails = {};
        if (full_name) updateDetails.full_name = full_name;
        if (phone) updateDetails.phone = phone;
        if (address) updateDetails.address = address;
        if (state_id) updateDetails.state_id = state_id;
        if (district_id) updateDetails.district_id = district_id;
        if (pincode) updateDetails.pincode = pincode;

        if (profile_image) {
            const oldImagePath = path.join(
                process.cwd(),
                "public",
                "user",
                updateDetails.profile_image
            );

            // Safely unlink if file exists
            if (fs.existsSync(oldImagePath)) {
                fs.unlinkSync(oldImagePath);
            }
            individualDetails.profile_image = profile_image;
        }

        const isUpdated = await IndividualDetails.update({
            updateDetails,
            where: { id: individualDetails.id },
        });

        if (!isUpdated) return res.status(500).json({ success: false, code: 500, message: "Updation failed!!!" });

        return res.status(200).json({ success: true, code: 200, message: "Employee details updated successfully" });

    } catch (error) {
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


export { currentUser, allUserList, userCountByNode, updateEmployeeDetails };