const { authUser } = require("../../Dbconfig/DatabaseConfig");

const UsergetController = async (req, res, next) => {
  try {
    const users = await authUser
      .find({}, { projection: { uid: 0 } })
      .sort({ _id: -1 })
      .toArray();
    res.status(200).send(users);
  } catch (error) {
    next(error);
  }
};

module.exports = UsergetController;
