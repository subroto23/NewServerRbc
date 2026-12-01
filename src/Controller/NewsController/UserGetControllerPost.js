const { NewsModel } = require("../../Dbconfig/DatabaseConfig");

const UserGetControllerPost = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    const posts = await NewsModel.find({ email }).toArray();
    posts.reverse();
    res.status(200).send(posts);
  } catch (error) {
    console.log(error);
    if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
};
module.exports = UserGetControllerPost;
