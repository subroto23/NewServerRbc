const createHttpError = require("http-errors");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { parseAmount, cleanText } = require("../../lib/money");
const { recordPayment, notify, readPaymentInput } = require("./cadaLedger");

const cadaPostController = async (req, res, next) => {
  try {
    const name = cleanText(req.body?.name, 120);
    if (!name) throw createHttpError(400, "নাম লিখুন");
    const fixedTk = parseAmount(req.body.fixedTk, { allowZero: true, field: "ধার্যকৃত টাকা" });
    const initialPaid = parseAmount(req.body.paidTk ?? 0, { allowZero: true, field: "প্রদানকৃত টাকা" });

    const { insertedId } = await Cada.insertOne({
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
