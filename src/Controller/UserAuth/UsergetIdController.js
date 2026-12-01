const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { authUser } = require("../../Dbconfig/DatabaseConfig");

const UsergetIdController = async (req, res, next) => {
  try {
    const user = await authUser.findOne(
      { _id: new ObjectId(req.params.id) },
      { projection: { uid: 0 } },
    );
    if (!user) throw createHttpError(404, "ইউজার পাওয়া যায়নি");
    res.status(200).send(user);
  } catch (error) {
    next(error);
  }
};

module.exports = UsergetIdController;
