const { topAppsBannerCollection } = require("../../Dbconfig/DatabaseConfig");
const { ObjectId } = require("mongodb");

const topAppsBannerPostController = async (req, res) => {
  try {
    const result = await topAppsBannerCollection.insertOne(req.body);
    return res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const topAppsBannerAllGetController = async (req, res) => {
  try {
    const result = await topAppsBannerCollection.find().toArray();
    return res.status(200).send(result.reverse());
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const topAppsBannerDeleteController = async (req, res) => {
  try {
    const id = req.params?.id;
    const filter = { _id: new ObjectId(id) };
    const result = await topAppsBannerCollection.deleteOne(filter);
    return res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const topBannerController = {
  topAppsBannerPostController,
  topAppsBannerAllGetController,
  topAppsBannerDeleteController,
};
module.exports = topBannerController;
