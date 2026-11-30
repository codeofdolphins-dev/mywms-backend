import jwt from "jsonwebtoken";
import { asyncHandler } from "../utils/asyncHandler.js";
import bcrypt from "bcrypt"
import { deleteTenantDatabase, rootDB } from "../db/tenantMenager.service.js";
import { deleteFile, moveFile } from "../utils/handelImage.js";
import { hashPassword, removeFirstWord } from "../helper/helper.js";
import { Op } from "sequelize";

// GET request
export const logout = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    try {
        const { id } = req.user;

        await User.update(
            { accessToken: null },
            { where: { id } }
        );

        return res.status(200).json({ success: true, code: 200, message: "Logged out successfully." });

    } catch (error) {
        console.log(error);
        return res.status(400).json({ success: false, code: 400, message: error.message })
    };
});


// POST request
export const register_company = asyncHandler(async (req, res) => {

    /** transaction instances from middleware */
    const t_Transaction = req?.transaction?.t_Transaction ?? null;
    const r_Transaction = req?.transaction?.r_Transaction ?? null;

    const transaction = await req.dbObject.transaction();
    const { Role, User, BusinessNode } = req.dbModels;

    let models = null;
    let rootTransaction = null;

    if (req?.rootModels) {
        models = req?.rootModels;
        rootTransaction = r_Transaction;

    } else {
        const { models: rootModels, rootSequelize } = await rootDB();

        models = rootModels;
        rootTransaction = await rootSequelize.transaction();
    }

    const { Tenant, TenantsName } = models;

    const dbName = req.headers["x-tenant-id"];

    try {
        const { email = "", password = "", name = "" } = req.body;

        if ([email, password, name].some(field => field === "")) throw new Error("All fields are required!!!");

        const companyRole = await Role.findOne({
            where: {
                role: dbName === "mywms" ? "owner" : "company"
            },
            transaction
        });
        if (!companyRole) throw new Error("Role 'company/owner' not found. Make sure roles are seeded.");

        const isRegister = await User.findOne({ where: { email }, transaction });
        if (isRegister) throw new Error(`Company with email: ${email} already exists!!!`);

        const isTenantUserExist = await Tenant.findOne({ where: { email }, transaction: rootTransaction });
        if (dbName === "mywms" && isTenantUserExist) {
            throw new Error(`Company with email: ${email} already exists!!!`);
        }

        const encryptPassword = await hashPassword(password);

        const user = await User.create({
            email,
            password: encryptPassword,
            company_name: name,
            is_owner: true,
        }, { transaction });

        await user.addRole(companyRole, { transaction });

        if (dbName === "mywms") {
            const [tenant, _] = await TenantsName.findOrCreate({
                where: { tenant: dbName },
                defaults: { tenant: dbName },
                transaction: rootTransaction
            });
            await Tenant.create({
                tenant_id: tenant.id,
                email,
                isOwner: true,
                companyName: name
            }, { transaction: rootTransaction });
        } else {
            // console.log("update tenant");

            await Tenant.update({
                password,
                companyName: name,
            }, {
                where: { email },
                transaction: rootTransaction
            });

            /** creating Speacial Node for owner */
            const businessNode = await BusinessNode.create({
                name
            }, { transaction });

            await user.addUserBusinessNode(businessNode.id, {
                through: { userRole: "OWNER" },
                transaction
            });
        }
        if (!user) throw new Error("Company Register Failed!!!");

        await rootTransaction.commit();
        await transaction.commit();

        // if (r_Transaction) await r_Transaction.commit();
        if (t_Transaction) await t_Transaction.commit();

        return res.status(200).json({ success: true, code: 200, message: "Company Register Successfully." });

    } catch (error) {
        await transaction.rollback();
        await rootTransaction.rollback();

        // if (r_Transaction) await r_Transaction.rollback();
        if (t_Transaction) await t_Transaction.rollback();

        if (dbName !== "mywms") await deleteTenantDatabase(dbName);
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


export const registerVendor = asyncHandler(async (req, res) => {
    const { models, rootSequelize } = await rootDB();
    const { Tenant, TenantsName } = models;
    const rootTransaction = await rootSequelize.transaction();

    const { User, VendorCategory, Role } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const dbName = req.headers["x-tenant-id"];

    try {
        const { email = "", password = "", full_name = "", vendor_category_id = "", gst_no = "", phone = "", company_name = "" } = req.body;

        if (
            [email, full_name, phone, password, vendor_category_id].some(item => item === "")
        ) throw new Error("Required fields are missing!!!");

        const vendorRole = await Role.findOne({ where: { role: "vendor" } });
        if (!vendorRole) throw new Error("Role not found. Make sure roles are seeded properly!!!");

        const vendorCategory = await VendorCategory.findByPk(Number(vendor_category_id));
        if (!vendorCategory) throw new Error("Category record not found!!!");

        const isExists = await User.findOne({ where: { email } });
        if (isExists) throw new Error(`Vendor with email: ${email} already exists!!!`);

        const hashPass = await hashPassword(password);

        const user = await User.create({
            email: email.toLowerCase().trim(),
            password: hashPass,
            name: {
                full_name,
                first_name: full_name.split(" ")[0],
                last_name: removeFirstWord(full_name),
            },
            phone_no: phone,
            vendor_category_id: vendorCategory.id,
            company_name,
            type: "external",
            meta: {
                gst_no
            }
        }, { transaction });

        await user.addRole(vendorRole, { transaction });

        const isTenantUserExist = await Tenant.findOne({ where: { email }, transaction: rootTransaction });
        if (isTenantUserExist) {
            throw new Error(`Vendor with email: ${email} already exists!!!`);
        }

        const tenantsName = await TenantsName.findOne({ where: { tenant: dbName } });
        await Tenant.create({
            tenant_id: tenantsName.id,
            email,
            password,
            companyName: company_name
        }, { transaction: rootTransaction });

        await transaction.commit();
        await rootTransaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Register Successfully" });

    } catch (error) {
        console.log(error);
        if (transaction) await transaction.rollback();
        if (rootTransaction) await rootTransaction.rollback();
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


export const registeredUserWithNodes = asyncHandler(async (req, res) => {
    const { User, ManufacturingUnit, Role } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const { models, rootSequelize } = await rootDB();
    const { Tenant, TenantsName } = models;
    const rootTransaction = await rootSequelize.transaction();

    const profile_image = req?.file?.filename || null;
    const dbName = req.headers["x-tenant-id"];

    // console.log(req.body); return

    try {
        let { email = "", password = "", full_name = "", phone_no = "", node_id = "", node = "", storeType = "", store_id = "", isNodeAdmin = "", dept = "" } = req.body;
        const loginUser = req.user;

        if (
            [email, full_name, phone_no, password].some(item => item === "")
        ) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "All fields are required!!!" });
        }
        node = JSON.parse(node);

        let roles = [];

        /** check user role base on store type */
        if (storeType) {
            if (storeType === "rm_store") {
                const store = await Role.findOne({ where: { role: "store_rm" } })
                if (store) roles.push(store.id);
            }
            if (storeType === "fg_store") {
                const store = await Role.findOne({ where: { role: "store_fg" } })
                if (store) roles.push(store.id);

            }
            if (storeType === "production") {
                const store = await Role.findOne({ where: { role: "store_wip" } })
                if (store) roles.push(store.id);
            }
        }

        /** check store */
        if (store_id) {
            const store = await ManufacturingUnit.findByPk(store_id);
            if (!store) {
                if (profile_image) await deleteFile(profile_image, dbName);
                await transaction.rollback();
                await rootTransaction.rollback();
                return res.status(400).json({ success: false, code: 400, message: "Store not found!!!" });
            }
        }

        /** check user role base on department */
        if (dept) {
            if (dept === "both") {
                const role1 = await Role.findOne({ where: { role: "sales" } })
                const role2 = await Role.findOne({ where: { role: "purchase" } })
                if (role1) roles.push(role1.id);
                if (role2) roles.push(role2.id);
            }
            if (dept === "sales") {
                const role1 = await Role.findOne({ where: { role: "sales" } })
                if (role1) roles.push(role1.id);
            }
            if (dept === "purchase") {
                const role2 = await Role.findOne({ where: { role: "purchase" } })
                if (role2) roles.push(role2.id);
            }
        }

        /** check user exist */
        const isRegister = await User.findOne({ where: { email } });
        if (isRegister) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(409).json({ success: false, code: 409, message: `User with email: ${email} already exists!!!` });
        }

        /** check user email exist in tenant or not */
        const isTenantUserExist = await Tenant.findOne({ where: { email }, transaction: rootTransaction });
        if (isTenantUserExist) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(409).json({ success: false, code: 409, message: `User with email: ${email} already exists!!!` });
        }

        const encryptPassword = await hashPassword(password);

        /** creating user */
        const user = await User.create({
            email: email.toLowerCase().trim(),
            password: encryptPassword,
            name: {
                full_name,
                first_name: full_name.split(" ")[0],
                last_name: removeFirstWord(full_name),
            },
            phone_no,
            ...(profile_image && { profile_image: `${dbName}/${profile_image}` }),
            company_name: loginUser.company_name,
        }, { transaction });

        /** creating user in tenant */
        const tenantsName = await TenantsName.findOne({ where: { tenant: dbName } });
        await Tenant.create({
            tenant_id: tenantsName.id,
            email,
            password,
            companyName: loginUser.company_name
        }, { transaction: rootTransaction });


        /** link user with node if node available */
        if (node_id) {
            await user.addUserBusinessNode(node_id, {
                through: {
                    ...(dept && dept !== "null" && { department: dept }),
                    ...(isNodeAdmin && isNodeAdmin !== "null" && { isNodeAdmin: Boolean(isNodeAdmin) }),
                    ...(store_id && store_id !== "null" && { store_id: Number(store_id) }),
                },
                transaction
            });

            // for root level department
            if (dept && roles.length > 0) {
                await user.setRoles(roles, { transaction });
            }

            // for manufacturing node
            if (storeType && roles.length > 0) {
                await user.setRoles(roles, { transaction });
            }

            // for warehouse and partner node
            if (isNodeAdmin && isNodeAdmin === "true") {
                if (node?.businessNode?.type?.category === "warehouse") {
                    const warehouseRole = await Role.findOne({ where: { role: "warehouse" } })
                    if (!warehouseRole) throw new Error("Warehouse role not found!!!")
                    await user.setRoles([warehouseRole.id], { transaction });
                }
                if (node?.businessNode?.type?.category === "partner") {
                    const partnerRole = await Role.findOne({ where: { role: "partner" } })
                    if (!partnerRole) throw new Error("Partner role not found!!!")
                    await user.setRoles([partnerRole.id], { transaction });
                }
            }
        }

        await transaction.commit();
        await rootTransaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Register Successfully." });

    } catch (error) {
        if (profile_image) await deleteFile(profile_image, dbName);
        await transaction.rollback();
        await rootTransaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

// PUT
export const updateUser = asyncHandler(async (req, res) => {

    // console.log(req.body); 
    // console.log(JSON.parse(req.body.node));

    // return

    const { User } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const { models, rootSequelize } = await rootDB();
    const { Tenant } = models;
    const rootTransaction = await rootSequelize.transaction();

    const profile_image = req?.file?.filename || null;
    const dbName = req.headers["x-tenant-id"];

    try {
        let { id, email = "", password = "", full_name = "", phone_no = "" } = req.body;

        if (!id || !email) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(400).json({ success: false, code: 400, message: "Id & email both must required!!!" });
        }

        const user = await User.findByPk(Number(id));
        if (!user) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(409).json({ success: false, code: 409, message: `User with id not found!!!` });
        }

        if (full_name) {
            user.name = {
                full_name,
                first_name: full_name.split(" ")[0],
                last_name: removeFirstWord(full_name),
            }
        }
        if (phone_no) user.phone_no = phone_no;
        if (profile_image) {
            await deleteFile(user.profile_image, dbName);
            user.profile_image = `${dbName}/${profile_image}`;
        }
        if (password) user.password = await hashPassword(password);


        const tenant = await Tenant.findOne({ where: { email: user.email } });
        if (!tenant) {
            if (profile_image) await deleteFile(profile_image, dbName);
            await transaction.rollback();
            await rootTransaction.rollback();
            return res.status(404).json({ success: false, code: 404, message: `Tenant record not found for email: ${user.email}` });
        }
        if (password) tenant.password = password;


        /** last save all updates */
        await user.save({ transaction });
        await tenant.save({ transaction: rootTransaction });


        await transaction.commit();
        await rootTransaction.commit();
        return res.status(200).json({ success: true, code: 200, message: "Register Successfully." });

    } catch (error) {
        if (profile_image) await deleteFile(profile_image, dbName);
        await transaction.rollback();
        await rootTransaction.rollback();
        console.log(error);
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


// DELETE
export const deleteUser = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    const transaction = await req.dbObject.transaction();

    const { rootSequelize, models: { Tenant } } = await rootDB();
    const rootTransaction = await rootSequelize.transaction();


    try {
        const { targetEmail } = req.params;
        if (!targetEmail) return res.status(400).json({ success: false, code: 400, message: "Target email is required!!!" });

        const user = await User.findOne({
            where: { email: { [Op.iLike]: targetEmail?.trim() } }
        });
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User not found!!!" });

        const tenant = await Tenant.findOne({
            where: {
                email: { [Op.iLike]: targetEmail?.trim() },
                isOwner: false
            }
        });
        if (!tenant) return res.status(400).json({ success: false, code: 400, message: "Tenant record not found!!!" });

        await user.destroy({ where: { email: targetEmail }, transaction });
        await tenant.destroy({ where: { email: targetEmail }, transaction: rootTransaction });

        await transaction.commit();
        await rootTransaction.commit();

        return res.status(200).json({ success: true, code: 200, message: "User deleted successfully" });

    } catch (error) {
        console.log(error);
        await transaction.rollback();
        await rootTransaction.rollback();
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});



export const login = asyncHandler(async (req, res) => {
    const { User, Role } = req.dbModels;
    try {
        const { email = "", password = "" } = req.body;

        if (!email || !password) return res.status(400).json({ success: false, code: 400, message: "Email and Password are required!" });

        const user = await User.findOne({
            where: { email: { [Op.iLike]: email.trim() } },
            attributes: ["id", "email", "password"],
            include: [
                {
                    model: Role,
                    as: "roles",
                    attributes: ["role"],
                    through: { attributes: [] }
                }
            ]
        });
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User not found!!!" });

        const is_password_matched = await bcrypt.compare(password, user.password);

        if (is_password_matched) {
            const roles = user.roles.map(role => role.role);
            const isAdmin = ["system", "owner", "company", "admin"].some(role => roles.includes(role));

            const token = jwt.sign(
                {
                    id: user.id,
                    role: user.roles,
                    isAdmin
                },
                process.env.TOKEN_SECRET,
                {
                    expiresIn: process.env.TOKEN_EXPIRY
                }
            );

            await user.update(
                { accessToken: token }
            );

            const plainUser = user.get({ plain: true });

            delete plainUser.password;
            plainUser.roles = roles;

            return res.status(200).json({ success: true, code: 200, message: "Login Successfully", token: token, tenant: req.headers['x-tenant-id'] });
        }
        return res.status(401).json({ success: false, code: 401, message: "Wrong Password!" });

    } catch (error) {
        console.log(error);
        return res.status(400).json({ success: false, code: 400, message: error.message });
    };
});

export const request_otp = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    try {
        const { email = "" } = req.body;

        if (!email) return res.status(400).json({ success: false, code: 400, message: "Email must required!" });

        const user = await User.findOne({ where: { email: { [Op.iLike]: email.trim() } } });
        if (!user) return res.status(400).json({ success: false, code: 400, message: "User Not Found!" });

        const otp = generateOTP();

        const options = {
            httpOnly: true,
            secure: true
        };

        return res
            .status(200)
            .cookie("otp", otp, options)
            .json({ success: true, code: 200, message: "OTP send successfully", otp });

    } catch (error) {
        console.log(error);
        return res.status(400).json({ success: false, code: 400, message: error.message });
    }
});

export const verify_otp = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    try {
        const { email = "", userOTP = "" } = req.body;

        if (!email) return res.status(400).json({ success: false, code: 400, message: "Email must required!" });

        const user = await User.findOne({ where: { email: email.toLowerCase().trim() } });

        if (!user) return res.status(400).json({ success: false, code: 400, message: "User Not Found!" });

        if (userOTP !== req.cookies.otp) return res.status(400).json({ success: false, code: 400, message: "Wrong OTP!" });

        const options = {
            httpOnly: true,
            secure: true
        };

        return res
            .status(200)
            .clearCookie("otp", options)
            .cookie("is_otp", true, options)
            .json({ success: true, code: 200, message: "OTP Verified." });

    } catch (error) {
        console.log(error);
        return res.status(400).json({ success: false, code: 400, message: error.message });
    }
});

export const forgetPassword = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    try {
        const { email = "", password = "" } = req.body;

        if (!email) return res.status(400).json({ success: false, code: 400, message: "Email must required!" });
        const user = await User.findOne({ where: { email } });
        if (!user) return res.status(404).json({ success: false, code: 404, message: "user not found!" });

        if (password && req.cookies.is_otp) {
            const encryptPassword = await hashPassword(password);

            await User.update(
                { password: encryptPassword },
                { where: { id: user.id } }
            );

            const options = {
                httpOnly: true,
                secure: true
            };

            return res
                .status(200)
                .clearCookie("is_otp", options)
                .json({ success: true, code: 200, message: "Password changed Successfully." });
        }

        return res.status(400).json({ success: false, code: 400, message: "Link Expired!!! Verify email again." });

    } catch (error) {
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});

export const resetPassword = asyncHandler(async (req, res) => {
    const { User } = req.dbModels;
    try {

        const { oldPassword = "", newPassword = "" } = req.body;
        const { email } = req.user;

        if (!oldPassword && !newPassword) return res.status(400).json({ success: false, code: 400, message: "Both password are required!" });

        const user = await User.findOne({ where: { email } });
        if (!user) return res.status(404).json({ success: false, code: 404, message: "user not found!" });

        const isPassMatched = await bcrypt.compare(oldPassword, user.password);

        if (!isPassMatched) return res.status(400).json({ success: false, code: 400, message: "Old Password wrong!" });

        const encryptPassword = await hashPassword(newPassword);

        await User.update(
            { password: encryptPassword },
            { where: { email } }
        );
        return res.status(200).json({ success: true, code: 200, message: "Password reset Successfully." });

    } catch (error) {
        return res.status(500).json({ success: false, code: 500, message: error.message });
    }
});


/** ================================== helper =============================== */
function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
};