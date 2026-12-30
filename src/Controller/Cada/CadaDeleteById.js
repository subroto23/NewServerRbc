const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { assertOpen } = require("./campaigns");

// Income entries created from this chanda stay in the income table on purpose:
// that money was really received.
const cadaDeleteById = async (req, res, next) => {
  try {
    const _id = new ObjectId(req.params.id);
    const found = await Cada.findOne({ _id }, { projection: { campaignId: 1, paidTk: 1, name: 1 } });
    if (found) await assertOpen(found.campaignId);
    // টাকা জমা আছে এমন নাম মুছলে হিসাব হারিয়ে যায়: আগে বিয়োগ করে শূন্য করতে হয়
    if (found && Number(found.paidTk) > 0) throw createHttpError(409, `${found.name}-এর জমা আছে; আগে জমা বিয়োগ করে শূন্য করুন, তারপর মুছুন`);
    const deleted = await Cada.findOneAndDelete({ _id });
    if (!deleted) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    return handleSuccess(res, { message: "সফলভাবে তথ্যটি ডিলেট করা হয়েছে", payload: deleted });
  } catch (error) {
    next(error);
  }
};

module.exports = cadaDeleteById;
