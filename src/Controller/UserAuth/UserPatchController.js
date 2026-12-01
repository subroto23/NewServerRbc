const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { ALL_ROLES } = require("../../lib/roles");

const UserPatchController = async (req, res, next) => {
  try {
    const { role } = req.body || {};
    if (!ALL_ROLES.includes(role)) {
      throw createHttpError(400, "অবৈধ রোল");
    }
    const target = await authUser.findOne({ _id: new ObjectId(req.params.id) });
    if (!target) throw createHttpError(404, "ইউজার পাওয়া যায়নি");
    if (target.email === req.user.email && role !== "admin") {
      throw createHttpError(400, "নিজের অ্যাডমিন রোল নিজে সরানো যাবে না");
    }
    const result = await authUser.updateOne(
      { _id: target._id },
      { $set: { role, roleUpdatedBy: req.user.email, roleUpdatedAt: new Date() } },
    );
    res.status(200).send(result);
  } catch (error) {
    next(error);
  }
};

module.exports = UserPatchController;
