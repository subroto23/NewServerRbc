const { authUser } = require("../../Dbconfig/DatabaseConfig");

const singleUsergetController = async (req, res, next) => {
  try {
    const user = await authUser.findOne(
      { email: req.user.email },
      { projection: { uid: 0 } },
    );
    res.status(200).send(user);
  } catch (error) {
    next(error);
  }
};

module.exports = singleUsergetController;
