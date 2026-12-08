const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { ALL_ROLES } = require("../../lib/roles");
const { cleanPermissions } = require("../../lib/permissions");
const { cleanRoleIds, allRoles } = require("../../lib/access");

/**
 * Changes a user's base role and/or the extra access the super admin gives:
 *   { role, extraRoles: [customRoleId], permissions: [permissionKey] }
 * Any of the three may be sent; the old and new values go to the activity log.
 */
const UserPatchController = async (req, res, next) => {
  try {
    const body = req.body || {};
    const target = await authUser.findOne({ _id: new ObjectId(req.params.id) });
    if (!target) throw createHttpError(404, "ইউজার পাওয়া যায়নি");

    const set = {};
    if (body.role !== undefined) {
      if (!ALL_ROLES.includes(body.role)) throw createHttpError(400, "অবৈধ রোল");
      if (target.email === req.user.email && body.role !== "admin") {
        throw createHttpError(400, "নিজের অ্যাডমিন রোল নিজে সরানো যাবে না");
      }
      set.role = body.role;
    }
    if (body.extraRoles !== undefined) set.extraRoles = await cleanRoleIds(body.extraRoles);
    if (body.permissions !== undefined) set.permissions = cleanPermissions(body.permissions);
    if (!Object.keys(set).length) throw createHttpError(400, "পরিবর্তনের কিছু পাঠানো হয়নি");

    const result = await authUser.updateOne(
      { _id: target._id },
      { $set: { ...set, roleUpdatedBy: req.user.email, roleUpdatedAt: new Date() } },
    );
    // রোলের নামও রাখা হয়, যাতে পরে রোল মুছে বা নাম বদলালেও ইতিহাস বোঝা যায়
    const names = Object.fromEntries((await allRoles()).map((r) => [String(r._id), r.name]));
    const named = (ids = []) => ids.map((id) => names[String(id)] || "মুছে ফেলা রোল");
    req.audit = {
      before: {
        role: target.role || "user",
        extraRoles: target.extraRoles || [],
        extraRoleNames: named(target.extraRoles || []),
        permissions: cleanPermissions(target.permissions || []),
      },
      after: { ...set, ...(set.extraRoles ? { extraRoleNames: named(set.extraRoles) } : {}) },
      target: { name: target.name || "", email: target.email },
      note: `${target.name || target.email}-এর রোল/অনুমতি পরিবর্তন`,
    };
    res.status(200).send(result);
  } catch (error) {
    next(error);
  }
};

module.exports = UserPatchController;
