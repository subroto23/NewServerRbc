const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { client, DueModel, dueTransactions } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { parseAmount, toNumber, round2, cleanText, isoDate } = require("../../lib/money");

/**
 * Every change to a due account is stored as a transaction, and the account
 * totals are updated in the same database transaction, so the history and
 * the balance can never disagree.
 *
 *   deposit  (জমা)    the person paid money back      → paidTk  + amount
 *   give     (প্রদান)  the club gave the person more   → fixedTk + amount
 *   withdraw (উঠানো)  money taken back out of paidTk  → paidTk  - amount
 */
const TYPES = {
  deposit: { label: "জমা", field: "paidTk", sign: 1 },
  give: { label: "প্রদান", field: "fixedTk", sign: 1 },
  withdraw: { label: "উঠানো", field: "paidTk", sign: -1 },
};

const summarize = (due) => {
  const fixedTk = toNumber(due.fixedTk);
  const paidTk = toNumber(due.paidTk);
  return { fixedTk, paidTk, remaining: round2(fixedTk - paidTk) };
};

const applyChange = async ({ dueId, type, amount, note, date, user, reversalOf = null }) => {
  const rule = TYPES[type];
  const session = client.startSession();
  try {
    let saved;
    await session.withTransaction(async () => {
      const due = await DueModel.findOne({ _id: dueId }, { session });
      if (!due) throw createHttpError(404, "বকেয়ার তথ্য পাওয়া যায়নি");

      const before = summarize(due);
      const next = { ...before };
      next[rule.field] = round2(before[rule.field] + rule.sign * amount);
      if (next[rule.field] < 0) {
        throw createHttpError(400, `${rule.label} করার মতো পর্যাপ্ত টাকা নেই`);
      }
      next.remaining = round2(next.fixedTk - next.paidTk);

      await DueModel.updateOne(
        { _id: dueId },
        { $set: { fixedTk: next.fixedTk, paidTk: next.paidTk, due: next.remaining, updatedAt: new Date() } },
        { session },
      );

      saved = {
        dueId,
        name: due.name,
        type,
        label: rule.label,
        amount,
        note,
        date,
        before,
        after: next,
        reversalOf,
        createdBy: { email: user.email, name: user.name },
        createdAt: new Date(),
      };
      const { insertedId } = await dueTransactions.insertOne(saved, { session });
      saved._id = insertedId;

      if (reversalOf) {
        const result = await dueTransactions.updateOne(
          { _id: reversalOf, reversedBy: { $exists: false } },
          { $set: { reversedBy: insertedId, reversedAt: new Date() } },
          { session },
        );
        if (result.modifiedCount !== 1) throw createHttpError(409, "এই লেনদেনটি আগেই বাতিল করা হয়েছে");
      }
    });
    return saved;
  } finally {
    await session.endSession();
  }
};

const addTransaction = async (req, res, next) => {
  try {
    const type = req.body?.type;
    if (!TYPES[type]) throw createHttpError(400, "লেনদেনের ধরন সঠিক নয়");
    const transaction = await applyChange({
      dueId: new ObjectId(req.params.id),
      type,
      amount: parseAmount(req.body.amount),
      note: cleanText(req.body.note),
      date: isoDate(req.body.date),
      user: req.user,
    });
    return handleSuccess(res, {
      statusCode: 201,
      message: `${TYPES[type].label} সফলভাবে সংরক্ষণ হয়েছে`,
      payload: transaction,
    });
  } catch (error) {
    next(error);
  }
};

const OPPOSITE = { deposit: "withdraw", withdraw: "deposit" };

/** Cancels a wrong entry by posting an opposite entry; history is never erased. */
const reverseTransaction = async (req, res, next) => {
  try {
    const original = await dueTransactions.findOne({
      _id: new ObjectId(req.params.txId),
      dueId: new ObjectId(req.params.id),
    });
    if (!original) throw createHttpError(404, "লেনদেনটি পাওয়া যায়নি");
    if (original.reversedBy || original.reversalOf) {
      throw createHttpError(409, "এই লেনদেনটি বাতিল করা যাবে না");
    }

    let transaction;
    if (original.type === "give") {
      // There is no opposite type for "give", so post a negative adjustment.
      transaction = await applyChange({
        dueId: original.dueId,
        type: "give",
        amount: -original.amount,
        note: `বাতিল: ${original.note || original.label}`,
        date: isoDate(),
        user: req.user,
        reversalOf: original._id,
      });
    } else {
      transaction = await applyChange({
        dueId: original.dueId,
        type: OPPOSITE[original.type],
        amount: original.amount,
        note: `বাতিল: ${original.note || original.label}`,
        date: isoDate(),
        user: req.user,
        reversalOf: original._id,
      });
    }
    return handleSuccess(res, { statusCode: 201, message: "লেনদেনটি বাতিল করা হয়েছে", payload: transaction });
  } catch (error) {
    next(error);
  }
};

const listTransactions = async (req, res, next) => {
  try {
    const dueId = new ObjectId(req.params.id);
    const [due, history] = await Promise.all([
      DueModel.findOne({ _id: dueId }),
      dueTransactions.find({ dueId }).sort({ createdAt: -1 }).limit(500).toArray(),
    ]);
    if (!due) throw createHttpError(404, "বকেয়ার তথ্য পাওয়া যায়নি");
    return handleSuccess(res, {
      message: "লেনদেনের ইতিহাস",
      payload: { due: { ...due, ...summarize(due) }, history },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { addTransaction, reverseTransaction, listTransactions, summarize };
