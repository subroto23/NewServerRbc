const { pujaparbon } = require("../../Dbconfig/DatabaseConfig");

const PujaparbonPostController = async (req, res) => {
  try {
    const result = await pujaparbon.insertOne(req?.body);
    res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = PujaparbonPostController;
