const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel, dueTransactions, client } = require("../../Dbconfig/DatabaseConfig");
const { parseAmount, cleanText, isoDate } = require("../../lib/money");
const createHttpError = require("http-errors");

const DuePostController = async (req, res, next) => {
  try {
    const name = cleanText(req.body?.name, 120);
    const source = cleanText(req.body?.source, 500);
    if (!name) throw createHttpError(400, "নাম লিখুন");
    const fixedTk = parseAmount(req.body.fixedTk, { allowZero: true, field: "বকেয়ার পরিমাণ" });
    const paidTk = parseAmount(req.body.paidTk ?? 0, { allowZero: true, field: "প্রদানকৃত টাকা" });

    const session = client.startSession();
    let insertedId;
    try {
      await session.withTransaction(async () => {
        const now = new Date();
        ({ insertedId } = await DueModel.insertOne(
          { name, source, fixedTk, paidTk, due: fixedTk - paidTk, createdAt: now, createdBy: req.user.email },
          { session },
        ));
        const opening = [];
        if (fixedTk > 0) opening.push({ type: "give", label: "প্রদান", amount: fixedTk });
        if (paidTk > 0) opening.push({ type: "deposit", label: "জমা", amount: paidTk });
        if (opening.length) {
          await dueTransactions.insertMany(
            opening.map((entry) => ({
              ...entry,
              dueId: insertedId,
              name,
              note: "প্রারম্ভিক হিসাব",
              date: isoDate(),
              createdBy: { email: req.user.email, name: req.user.name },
              createdAt: now,
            })),
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }

    return handleSuccess(res, { statusCode: 201, message: "আবেদনটি সফল হয়েছে", payload: { insertedId } });
  } catch (error) {
    next(error);
  }
};

module.exports = DuePostController;
