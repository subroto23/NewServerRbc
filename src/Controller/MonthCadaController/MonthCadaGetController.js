const { monthcada } = require("../../Dbconfig/DatabaseConfig");
const calculateTotalMonths = require("../../utlis/calculateTotalMonths");

const MonthCadaGetController = async (req, res) => {
  try {
    const emailValue = req?.decoded?.email;
    if (!emailValue) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const result = await monthcada.findOne({ email: emailValue });
    // No subscription record yet (e.g. a new member): answer with an empty history.
    if (!result) {
      return res.status(200).send({ name: req?.decoded?.name || "", email: emailValue, payment: [], monthCount: 0 });
    }
    const { month = [], name, email } = result;
    const originalArray = (Array.isArray(month) ? month : []).map((data, idx) =>
      data === 1 ? (idx < 60 ? 100 : 50) : 0,
    );
    const subMonth = [];
    for (let i = 0; i <= originalArray.length; i = i + 12) {
      subMonth.push(originalArray.slice(i, i + 12));
    }
    const resultValue = {
      name,
      email,
      payment: subMonth.reverse(),
      // Unpaid months for this member only (same formula as the admin list),
      // so members never need the list of everyone's dues.
      monthCount: Math.abs((Array.isArray(month) ? month.length : 0) - calculateTotalMonths()),
    };
    return res.status(200).send(resultValue);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = MonthCadaGetController;
