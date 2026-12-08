const { authUser } = require("../../Dbconfig/DatabaseConfig");

const UsergetController = async (req, res, next) => {
  try {
    // Super admin sees everything; others with a permission (e.g. to take
    // monthly subscriptions) only get what they need to pick a member.
    const full = req.user?.role === "admin";
    const users = await authUser
      .find({}, { projection: full ? { uid: 0 } : { name: 1, email: 1, role: 1, phone: 1 } })
      .sort({ _id: -1 })
      .toArray();
    res.status(200).send(users);
  } catch (error) {
    next(error);
  }
};

module.exports = UsergetController;
