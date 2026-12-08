const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { parseAmount, cleanText, toEnglishDigits } = require("../../lib/money");
const { recordPayment, notify, readPaymentInput } = require("./cadaLedger");
const { assertOpen } = require("./campaigns");

/**
 * Edits name / fixed amount, and optionally records a new payment (payTk).
 * The payment goes to the income table unless addToIncome is false, which
 * is the manual fallback the old workflow used.
 */
const CadaUpdateController = async (req, res, next) => {
  try {
    const _id = new ObjectId(req.params.id);
    const cada = await Cada.findOne({ _id });
    if (!cada) throw createHttpError(404, "চাঁদার তথ্য পাওয়া যায়নি");
    await assertOpen(cada.campaignId);

    const details = {};
    const name = cleanText(req.body?.name, 120);
    if (name) details.name = name;
    if (req.body?.fixedTk !== undefined && String(req.body.fixedTk).trim() !== "") {
      details.fixedTk = parseAmount(req.body.fixedTk, { allowZero: true, field: "ধার্যকৃত টাকা" });
    }
    if (Object.keys(details).length) {
      await Cada.updateOne({ _id }, { $set: { ...details, updatedAt: new Date() } });
    }

    const payText = toEnglishDigits(req.body?.payTk ?? req.body?.amount ?? "").trim();
    let payment = null;
    if (payText && Number(payText) !== 0) {
      payment = await recordPayment({
        ...readPaymentInput({ ...req.body, amount: payText }),
        cadaId: _id,
        user: req.user,
      });
      notify(payment.name, payment.amount);
    }

    return handleSuccess(res, {
      statusCode: 201,
      message: payment?.earnId ? "আপডেট হয়েছে এবং আয়ের টেবিলে যুক্ত হয়েছে" : "আপডেট করা হয়েছে",
      payload: { payment },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = CadaUpdateController;
