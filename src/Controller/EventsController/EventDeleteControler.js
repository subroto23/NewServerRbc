const { ObjectId } = require("mongodb");
const { EventsModel } = require("../../Dbconfig/DatabaseConfig");

const eventsDeleteController = async (req, res) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const id = req?.params?.id;
    const result = await EventsModel.deleteOne({ _id: new ObjectId(id) });
    res.status(200).send(result);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = eventsDeleteController;
