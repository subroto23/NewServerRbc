const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { client, Cada, cadaPayments, earnsCollection } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { parseAmount, toNumber, round2, cleanText, isoDate } = require("../../lib/money");
const sendPushNotification = require("../Notification/pushNotification");

const EARN_CATEGORIES = ["village", "rbc"];

/**
 * Records a chanda payment. When addToIncome is on, the chanda total and the
 * income-table entry are written in one transaction: either both are saved
 * or neither is.
 */
const recordPayment = async ({ cadaId, amount, note, date, addToIncome, category, user, fixedTk, extra = {} }) => {
  const session = client.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const cada = await Cada.findOne({ _id: cadaId }, { session });
      if (!cada) throw createHttpError(404, "চাঁদার তথ্য পাওয়া যায়নি");
      const { pronamiCampaigns } = require("../../Dbconfig/DatabaseConfig");
      const camp = cada.campaignId ? await pronamiCampaigns.findOne({ _id: cada.campaignId }, { session, projection: { name: 1, year: 1 } }) : null;
      const label = camp ? `${require("./campaigns").titleOf(camp)} প্রণামী` : "পূজার চাঁদা";

      const paidBefore = toNumber(cada.paidTk);
      const paidAfter = round2(paidBefore + amount);
      // সংশোধন (বিয়োগ) হলে জমা কখনো শূন্যের নিচে যায় না
      if (paidAfter < 0) throw createHttpError(400, `এখন জমা আছে ${paidBefore} টাকা; এর বেশি বিয়োগ করা যায় না`);
      const set = { paidTk: paidAfter, updatedAt: new Date() };
      if (fixedTk !== undefined) set.fixedTk = fixedTk;
      await Cada.updateOne({ _id: cadaId }, { $set: set }, { session });

      const paymentId = new ObjectId();
      let earnId = null;
      if (addToIncome) {
        ({ insertedId: earnId } = await earnsCollection.insertOne(
          {
            earnDate: date,
            senderName: cada.name,
            earnDetails: note ? `${label} - ${note}` : label,
            earnValue: amount,
            catagory: category,
            type: "pujaCada",
            source: "cada",
            cadaId,
            paymentId,
            createdBy: user.email,
            createdAt: new Date(),
          },
          { session },
        ));
      }

      result = {
        _id: paymentId,
        cadaId,
        name: cada.name,
        amount,
        note,
        date,
        paidBefore,
        paidAfter,
        earnId,
        ...extra,
        createdBy: { email: user.email, name: user.name },
        createdAt: new Date(),
      };
      await cadaPayments.insertOne(result, { session });
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const notify = (name, amount) =>
  sendPushNotification({
    title: `${name} পূজার প্রণামী প্রদান করেছেন`,
    description: `${amount} টাকা প্রদান করেছেন। পূজা কমিটির পক্ষ থেকে ধন্যবাদ`,
    deepLink: "rbc://meeting",
  }).catch((error) => console.error("push notification failed:", error.message));

const readPaymentInput = (body = {}) => ({
  amount: parseAmount(body.amount),
  note: cleanText(body.note),
  date: isoDate(body.date),
  // প্রণামী আলাদা হিসাব: আয়ের টেবিলে কখনো যোগ হয় না
  addToIncome: false,
  category: EARN_CATEGORIES.includes(body.category) ? body.category : "village",
});

const addPayment = async (req, res, next) => {
  try {
    const input = readPaymentInput(req.body);
    // minus: ভুল জমা ঠিক করা (বিয়োগ); জমা কখনো শূন্যের নিচে যায় না
    const minus = req.body?.minus === true || req.body?.minus === "true";
    if (minus) input.amount = -input.amount;
    const cadaId = new ObjectId(req.params.id);
    const cada = await Cada.findOne({ _id: cadaId }, { projection: { campaignId: 1 } });
    if (cada) await require("./campaigns").assertOpen(cada.campaignId);
    const payment = await recordPayment({ ...input, note: input.note || (minus ? "সংশোধন (বিয়োগ)" : ""), cadaId, user: req.user });
    if (!minus) notify(payment.name, payment.amount);
    return handleSuccess(res, {
      statusCode: 201,
      message: minus ? "বিয়োগ করা হয়েছে" : "জমা হয়েছে",
      payload: payment,
    });
  } catch (error) {
    next(error);
  }
};

const listPayments = async (req, res, next) => {
  try {
    const cadaId = new ObjectId(req.params.id);
    const [cada, history] = await Promise.all([
      Cada.findOne({ _id: cadaId }),
      cadaPayments.find({ cadaId }).sort({ createdAt: -1 }).limit(500).toArray(),
    ]);
    if (!cada) throw createHttpError(404, "চাঁদার তথ্য পাওয়া যায়নি");
    const { pronamiCampaigns } = require("../../Dbconfig/DatabaseConfig");
    const c = cada.campaignId ? await pronamiCampaigns.findOne({ _id: cada.campaignId }) : null;
    const campaign = c ? { _id: c._id, title: require("./campaigns").titleOf(c), status: c.status } : null;
    return handleSuccess(res, { message: "জমার ইতিহাস", payload: { cada, history, campaign } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /cada/details/bulk { campaignId, rows: [{ name, fixedTk }] } — একসাথে অনেক নাম।
 * তালিকায় আগে থেকে থাকা নাম বাদ যায় (skipped), বাকিগুলো যোগ হয়।
 */
const bulkAdd = async (req, res, next) => {
  try {
    const { resolveCampaign, assertOpen } = require("./campaigns");
    const campaign = await resolveCampaign(req, req.body?.campaignId || undefined);
    if (!campaign) throw createHttpError(400, "আগে একটি প্রণামীর তালিকা তৈরি করুন");
    await assertOpen(campaign._id);
    const rows = (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, 2000);
    const have = await Cada.find({ campaignId: campaign._id }, { projection: { name: 1 } }).toArray();
    const seen = new Set(have.map((x) => String(x.name).trim().toLowerCase()));
    const docs = [];
    const skipped = [];
    const now = new Date();
    for (const r of rows) {
      const name = cleanText(r?.name, 120);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) {
        skipped.push(name);
        continue;
      }
      seen.add(key);
      const fixed = Math.max(0, round2(toNumber(r?.fixedTk)));
      docs.push({ campaignId: campaign._id, name, fixedTk: fixed, paidTk: 0, createdAt: now, createdBy: req.user.email });
    }
    if (!docs.length && !skipped.length) throw createHttpError(400, "অন্তত একটি নাম লিখুন");
    if (docs.length) await Cada.insertMany(docs);
    return handleSuccess(res, { statusCode: 201, message: `${docs.length}টি নাম যোগ হয়েছে`, payload: { added: docs.length, skipped } });
  } catch (error) {
    next(error);
  }
};

module.exports = { recordPayment, addPayment, listPayments, notify, readPaymentInput, bulkAdd };
