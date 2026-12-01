const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel, dueTransactions, client } = require("../../Dbconfig/DatabaseConfig");

const DueDeleteController = async (req, res, next) => {
  try {
    const _id = new ObjectId(req.params.id);
    const session = client.startSession();
    let deletedCount = 0;
    try {
      await session.withTransaction(async () => {
        ({ deletedCount } = await DueModel.deleteOne({ _id }, { session }));
        await dueTransactions.deleteMany({ dueId: _id }, { session });
      });
    } finally {
      await session.endSession();
    }
    if (!deletedCount) throw createHttpError(404, "তথ্যটি খুজে পাওয়া যাচ্ছে না।");
    return handleSuccess(res, { message: "সফলভাবে তথ্যটি ডিলেট করা হয়েছে", payload: { deletedCount } });
  } catch (error) {
    next(error);
  }
};

module.exports = DueDeleteController;
