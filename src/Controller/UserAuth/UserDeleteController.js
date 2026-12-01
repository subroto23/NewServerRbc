const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { authUser } = require("../../Dbconfig/DatabaseConfig");

const UserDeleteController = async (req, res, next) => {
  try {
    const target = await authUser.findOne({ _id: new ObjectId(req.params.id) });
    if (!target) throw createHttpError(404, "ইউজার পাওয়া যায়নি");
    if (target.email === req.user.email) {
      throw createHttpError(400, "নিজের অ্যাকাউন্ট নিজে ডিলেট করা যাবে না");
    }
    const result = await authUser.deleteOne({ _id: target._id });
    res.status(200).send(result);
  } catch (error) {
    next(error);
  }
};

module.exports = UserDeleteController;
