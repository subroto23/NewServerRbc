const express = require("express");
const UserAuthPostController = require("../../Controller/UserAuth/UserAuthPostController");
const UsergetController = require("../../Controller/UserAuth/UsergetController");
const UsergetIdController = require("../../Controller/UserAuth/UsergetIdController");
const UserPatchController = require("../../Controller/UserAuth/UserPatchController");
const UserDeleteController = require("../../Controller/UserAuth/UserDeleteController");
const singleUsergetController = require("../../Controller/UserAuth/singleUsergetController");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { authLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const AuthRouter = express.Router();
AuthRouter.param("id", validateObjectId);

AuthRouter.post("/auth/create", authLimiter, UserAuthPostController);
// অ্যাপের ভেতরের ওয়েব পাতায় একই লগইন
AuthRouter.post("/auth/web-session", authLimiter, require("../../Controller/UserAuth/webSessionController"));
AuthRouter.get("/auth/single/user", VerifyToken, singleUsergetController);
AuthRouter.get("/auth/username/check", VerifyToken, require("../../Controller/UserAuth/usernameController").checkUsername);
AuthRouter.patch("/auth/username", VerifyToken, require("../../Controller/UserAuth/usernameController").setUsername);
AuthRouter.get("/auth/user", requireRole(ACCESS.admin), UsergetController);
AuthRouter.get("/auth/user/:id", requireRole(ACCESS.admin), UsergetIdController);
AuthRouter.patch("/auth/user/update/:id", requireRole(ACCESS.admin), UserPatchController);
AuthRouter.delete("/auth/user/delete/:id", requireRole(ACCESS.admin), UserDeleteController);

module.exports = AuthRouter;
