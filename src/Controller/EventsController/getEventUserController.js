const { EventsModel } = require("../../Dbconfig/DatabaseConfig");
const { isPaged, paginate, pageBody } = require("../../lib/paging");

const getEventUserController = async (req, res) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    if (isPaged(req)) {
      const page = await paginate(EventsModel, req, { filter: { email }, sortable: { date: "date", title: "title", created: "_id" }, defaultSort: "created", search: ["title", "subtitle"] });
      return res.status(200).send(pageBody(page));
    }
    const result = await EventsModel.find({ email }).toArray();
    res.status(200).send(result.reverse());
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = getEventUserController;
