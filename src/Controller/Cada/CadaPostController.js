const createHttpError = require("http-errors");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { parseAmount, cleanText } = require("../../lib/money");
const { recordPayment, notify, readPaymentInput } = require("./cadaLedger");
const { resolveCampaign, assertOpen, titleOf } = require("./campaigns");

const cadaPostController = async (req, res, next) => {
  try {
    const name = cleanText(req.body?.name, 120);
    if (!name) throw createHttpError(400, "নাম লিখুন");
    const fixedTk = parseAmount(req.body.fixedTk, { allowZero: true, field: "ধার্যকৃত টাকা" });
    const initialPaid = parseAmount(req.body.paidTk ?? 0, { allowZero: true, field: "প্রদানকৃত টাকা" });

    const campaign = await resolveCampaign(req, req.body?.campaignId || undefined);
    if (!campaign) throw createHttpError(400, "আগে একটি প্রণামীর তালিকা তৈরি করুন");
    await assertOpen(campaign._id);
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dup = await Cada.findOne({ campaignId: campaign._id, name: new RegExp(`^${escaped}$`, "i") });
    if (dup) throw createHttpError(409, `${name} এর নাম ${titleOf(campaign)}-এর তালিকায় আগেই আছে`);

    const { insertedId } = await Cada.insertOne({
      campaignId: campaign._id,
      name,
      fixedTk,
      paidTk: 0,
      createdAt: new Date(),
      createdBy: req.user.email,
    });

    if (initialPaid > 0) {
      try {
        await recordPayment({
          ...readPaymentInput({ ...req.body, amount: initialPaid }),
          cadaId: insertedId,
          user: req.user,
        });
      } catch (error) {
        await Cada.deleteOne({ _id: insertedId });
        throw error;
      }
      notify(name, initialPaid);
    }

    return handleSuccess(res, { statusCode: 201, message: "আবেদনটি সফল হয়েছে", payload: { insertedId } });
  } catch (error) {
    next(error);
  }
};

module.exports = cadaPostController;
