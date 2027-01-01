const { monthcada, authUser } = require("../../Dbconfig/DatabaseConfig");
const CalculateMonthAfterPaidClubCada = require("../../utlis/CalculateMonthAfterPaidClubCada");
const startClubYearsToCurrentYearsMonthCount = require("../../utlis/startClubYearsToCurrentYearsMonthCount");

// month[] index 0 is January 2015; each element is one month (1 = paid, 0 = waived).
const indexToMonth = (index) => ({ year: 2015 + Math.floor(index / 12), month: (index % 12) + 1 });

const MonthCadaPostController = async (req, res) => {
  try {
    const emailData = req?.decoded?.email;
    if (!emailData) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }

    const { email } = req.body || {};
    const pay = Math.max(0, parseInt(req.body?.pay, 10) || 0);
    const discount = Math.max(0, parseInt(req.body?.discount, 10) || 0);
    const perValue = Number(req.body?.perValue) || 50;
    if (!email || typeof email !== "string") return res.status(400).send({ success: false, message: "সদস্য নির্বাচন করুন" });
    if (!pay && !discount) return res.status(400).send({ success: false, message: "কমপক্ষে এক মাসের চাঁদা দিন" });

    if (pay > 600 || discount > 600) return res.status(400).send({ success: false, message: "মাসের সংখ্যা সঠিক নয়" });

    const member = await authUser.findOne({ email });
    if (!member) return res.status(404).send({ success: false, message: "সদস্য পাওয়া যায়নি" });

    if (pay > 0) await CalculateMonthAfterPaidClubCada(pay, perValue, email);

    const monthCount = startClubYearsToCurrentYearsMonthCount();
    await monthcada.updateOne(
      { email },
      { $setOnInsert: { name: member.name, month: new Array(Math.max(0, Number(monthCount) - 1)).fill(0) } },
      { upsert: true },
    );
    await monthcada.updateOne({ email, $expr: { $not: [{ $isArray: "$month" }] } }, { $set: { month: [] } });

    // একসাথে দুটি জমা এলেও কোনোটি হারায় না: তালিকার শেষে যোগ হয়, পুরো তালিকা বদলানো হয় না
    const added = pay > 0 ? new Array(pay).fill(1) : new Array(discount).fill(0);
    const record = await monthcada.findOneAndUpdate({ email }, { $push: { month: { $each: added } } }, { returnDocument: "before" });
    const before = record.month;
    const result = { acknowledged: true, matchedCount: 1, modifiedCount: 1 };

    // The months this entry covered, for the receipt shown after saving.
    const fromIndex = before.length;
    const toIndex = before.length + added.length - 1;
    return res.status(200).send({
      ...result,
      success: true,
      member: { name: member.name || record.name || "", email },
      paidMonths: pay,
      waivedMonths: pay > 0 ? 0 : discount,
      perValue,
      amount: pay * perValue,
      period: { from: indexToMonth(fromIndex), to: indexToMonth(toIndex) },
    });
  } catch (error) {
    console.log(error);
    if (!res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = MonthCadaPostController;
