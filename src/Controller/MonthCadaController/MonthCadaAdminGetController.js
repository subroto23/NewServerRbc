const { monthcada } = require("../../Dbconfig/DatabaseConfig");
const previousMonthGenerator = require("../../utlis/PreviousMonthGenerator");
const calculateTotalMonths = require("../../utlis/calculateTotalMonths");
const MonthCadaAdminGetController = async (req, res) => {
  try {
    // const email = req?.decoded?.email;
    // if (!email) {
    //   return;
    // }
    const totalMonths = calculateTotalMonths("data");
    const result = await monthcada
      .aggregate([
        {
          $project: {
            name: 1,
            email: 1,
            monthCount: {
              $abs: { $subtract: [{ $size: "$month" }, totalMonths] },
            },
          },
        },
      ])
      .toArray();

    // Previous month Values Getiing
    const updatedResult = previousMonthGenerator(result);
    //Client Response Send
    res.status(200).send(updatedResult);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = MonthCadaAdminGetController;
