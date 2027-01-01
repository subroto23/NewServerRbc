const { titleModel } = require("../../Dbconfig/DatabaseConfig");
const { keepVersion } = require("../../modules/trash/store");
const { handleSuccess } = require("../../Services/SuccessError");
const { ObjectId } = require("mongodb");

const titleUpdateController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const id = req.params.id;
    const { title } = req.body;
    const filter = { _id: new ObjectId(id) };
    const update = { $set: { title } };
    const options = { new: true };
    await keepVersion(titleModel, await titleModel.findOne(filter));
    const Updated = await titleModel.findOneAndUpdate(filter, update, options);
    return handleSuccess(res, {
      statusCode: 201,
      message: "আপডেট করা হয়েছে",
      payload: { Updated },
    });
  } catch (error) {
    next(error);
  }
};
module.exports = titleUpdateController;
