const { bottomAppsBannerCollection } = require("../../Dbconfig/DatabaseConfig");
const { ObjectId } = require("mongodb");

const bottomAppsBannerPostController = async (req, res) => {
  try {
    const result = await bottomAppsBannerCollection.insertOne(req.body);
    return res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const bottomAppsBannerAllGetController = async (req, res) => {
  try {
    const result = await bottomAppsBannerCollection.find().toArray();
    return res.status(200).send(result.reverse());
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const bottomAppsBannerDeleteController = async (req, res) => {
  try {
    const id = req.params?.id;
    const filter = { _id: new ObjectId(id) };
    const result = await bottomAppsBannerCollection.deleteOne(filter);
    return res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};

const bottomBannerController = {
  bottomAppsBannerPostController,
  bottomAppsBannerAllGetController,
  bottomAppsBannerDeleteController,
};
module.exports = bottomBannerController;
