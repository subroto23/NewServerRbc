const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel } = require("../../Dbconfig/DatabaseConfig");
const { cleanText } = require("../../lib/money");
const { addTransaction } = require("./dueLedger");

/**
 * Kept for older clients. A request carrying { paidTk } (the new running total)
 * is turned into a "deposit" or "withdraw" transaction so it is recorded in
 * the history. Name and description can still be edited here.
 */
const DueUpdateController = async (req, res, next) => {
  try {
    const _id = new ObjectId(req.params.id);
    const due = await DueModel.findOne({ _id });
    if (!due) throw createHttpError(404, "তথ্যটি খুজে পাওয়া যাচ্ছে না।");

    const details = {};
    if (req.body?.name !== undefined) details.name = cleanText(req.body.name, 120);
    if (req.body?.source !== undefined) details.source = cleanText(req.body.source, 500);
    if (Object.keys(details).length) await DueModel.updateOne({ _id }, { $set: details });

    if (req.body?.paidTk === undefined) {
      return handleSuccess(res, { statusCode: 200, message: "আপডেট করা হয়েছে", payload: details });
    }

    const difference = Number(req.body.paidTk) - Number(due.paidTk || 0);
    if (!Number.isFinite(difference) || difference === 0) {
      return handleSuccess(res, { statusCode: 200, message: "কোনো পরিবর্তন নেই", payload: {} });
    }
    req.body = {
      type: difference > 0 ? "deposit" : "withdraw",
      amount: Math.abs(difference),
      note: cleanText(req.body.note) || "আপডেট ফর্ম থেকে",
    };
    return addTransaction(req, res, next);
  } catch (error) {
    next(error);
  }
};

module.exports = DueUpdateController;
