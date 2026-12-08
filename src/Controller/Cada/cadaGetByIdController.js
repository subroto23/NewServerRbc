const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { pronamiCampaigns } = require("../../Dbconfig/DatabaseConfig");
const { titleOf } = require("./campaigns");

const cadaGetByIdController = async (req, res, next) => {
  try {
    const dataValue = await Cada.findOne({ _id: new ObjectId(req.params.id) });
    if (!dataValue) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    const c = dataValue.campaignId ? await pronamiCampaigns.findOne({ _id: dataValue.campaignId }) : null;
    const campaign = c ? { _id: c._id, title: titleOf(c), status: c.status } : null;
    return handleSuccess(res, { message: "সফলভাবে তথ্যটি পাওয়া গিয়েছে", payload: { ...dataValue, campaign } });
  } catch (error) {
    next(error);
  }
};

module.exports = cadaGetByIdController;
