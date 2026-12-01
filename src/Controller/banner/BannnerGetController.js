const { bannerCollection } = require("../../Dbconfig/DatabaseConfig");

const bannerAllGetController = async (req, res) => {
  try {
    const result = await bannerCollection.find().toArray();
    return res.status(200).send(result.reverse());
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = bannerAllGetController;
