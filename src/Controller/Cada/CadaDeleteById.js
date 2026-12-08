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
    const found = await Cada.findOne({ _id }, { projection: { campaignId: 1 } });
    if (found) await assertOpen(found.campaignId);
    const deleted = await Cada.findOneAndDelete({ _id });
    if (!deleted) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    return handleSuccess(res, { message: "সফলভাবে তথ্যটি ডিলেট করা হয়েছে", payload: deleted });
  } catch (error) {
    next(error);
  }
};

module.exports = cadaDeleteById;
