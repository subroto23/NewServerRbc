const { NewsModel } = require("../../Dbconfig/DatabaseConfig");
const { isPaged, paginate, pageBody } = require("../../lib/paging");

const UserGetControllerPost = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (isPaged(req)) {
      const page = await paginate(NewsModel, req, { filter: { email }, sortable: { date: "date", title: "title", created: "_id" }, defaultSort: "created", search: ["title"] });
      return res.status(200).send(pageBody(page));
    }
    const posts = await NewsModel.find({ email }).toArray();
    posts.reverse();
    res.status(200).send(posts);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = UserGetControllerPost;
