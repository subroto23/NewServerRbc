const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel } = require("../../Dbconfig/DatabaseConfig");
const { summarize } = require("./dueLedger");

const DueIdBasedSearchController = async (req, res, next) => {
  try {
    const dataValue = await DueModel.findOne({ _id: new ObjectId(req.params.id) });
    if (!dataValue) throw createHttpError(404, "তথ্যটি খুজে পাওয়া যাচ্ছে না।");
    return handleSuccess(res, {
      message: "সফলভাবে তথ্যটি পাওয়া গিয়েছে",
      payload: { dataValue: { ...dataValue, ...summarize(dataValue) } },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = DueIdBasedSearchController;
