const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { isPaged, paginate, pageBody } = require("../../lib/paging");

const UsergetController = async (req, res, next) => {
  try {
    // Super admin sees everything; others with a permission (e.g. to take
    // monthly subscriptions) only get what they need to pick a member.
    const full = req.user?.role === "admin";
    if (isPaged(req) && full) {
      const role = typeof req.query.role === "string" ? req.query.role : "";
      const filter = role === "user" ? { $or: [{ role: "user" }, { role: { $exists: false } }, { role: null }] } : role ? { role } : {};
      const page = await paginate(authUser, req, {
        filter,
        projection: { uid: 0 },
        sortable: { name: "name", email: "email", role: "role", created: "_id" },
        defaultSort: "created",
        search: ["name", "email", "phone"],
        date: { field: "createdAt", type: "date" },
      });
      const counts = await authUser.aggregate([{ $group: { _id: { $ifNull: ["$role", "user"] }, n: { $sum: 1 } } }]).toArray();
      return res.status(200).send(pageBody(page, { counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) }));
    }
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
