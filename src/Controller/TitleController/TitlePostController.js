const createHttpError = require("http-errors");
const { handleSuccess } = require("../../Services/SuccessError");
const { titleModel } = require("../../Dbconfig/DatabaseConfig");

const titlePostController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const { title } = req.body;
    const bodyDatas = {
      title,
    };
    const postData = await titleModel.insertOne(bodyDatas);
    if (!postData) {
      throw createHttpError("আপনার টাইটেল তৈরির আবেদনটি ব্যার্থ হয়েছে।");
    }
    return handleSuccess(res, {
      statusCode: 200,
      message: "আবেদনটি সফল হয়েছে",
      payload: {},
    });
  } catch (error) {
    console.log(error.message);
    next(error);
  }
};
module.exports = titlePostController;
