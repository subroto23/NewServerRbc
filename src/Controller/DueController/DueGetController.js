const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel } = require("../../Dbconfig/DatabaseConfig");
const { summarize } = require("./dueLedger");

const DueGetController = async (req, res, next) => {
  try {
    const data = await DueModel.find().sort({ _id: -1 }).toArray();
    return handleSuccess(res, {
      message: "সফলভাবে ডাটা পাওয়া গিয়েছে",
      payload: data.map((due) => ({ ...due, ...summarize(due) })),
    });
  } catch (error) {
    next(error);
  }
};

module.exports = DueGetController;
