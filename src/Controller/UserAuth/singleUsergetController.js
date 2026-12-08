const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { effectivePermissions, roleNames } = require("../../lib/access");

const singleUsergetController = async (req, res, next) => {
  try {
    const user = await authUser.findOne(
      { email: req.user.email },
      { projection: { uid: 0 } },
    );
    if (!user) return res.status(200).send(user);
    // The website shows tabs from these: base role + extra permissions.
    const [effective, customRoleNames] = await Promise.all([
      user.role === "admin" ? [] : effectivePermissions(user),
      roleNames(user),
    ]);
    res.status(200).send({ ...user, effectivePermissions: effective, customRoleNames });
  } catch (error) {
    next(error);
  }
};

module.exports = singleUsergetController;
