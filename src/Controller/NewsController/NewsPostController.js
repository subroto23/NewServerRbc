const { clientUrl } = require("../../secret");
const createHttpError = require("http-errors");
const { handleSuccess } = require("../../Services/SuccessError");
const { NewsModel } = require("../../Dbconfig/DatabaseConfig");
const sendPushNotification = require("../Notification/pushNotification");

const newsPostController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const { title, details, image, createdBy, metaImage } = req.body;
    const dataValues = {
      date: new Date(),
      title,
      details,
      createdBy,
      email,
      image,
      metaImage,
    };
    const publishNews = await NewsModel.insertOne(dataValues);

    //send notification
    try {
      await sendPushNotification({
        title: title ||  `রূপসী বাংলা ক্লাবের ওয়েবসাইটে ${createdBy} পোস্ট করেছেন`,
        description: details || `পোস্টটি দেখতে ওয়েবসাইট ভিজিট করুন`,
        deepLink: `${clientUrl}/post/view/${publishNews.insertedId}`,
        imageLink: image || metaImage || "",
      });
    } catch (error) {
      console.log(error);
      if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }

    return handleSuccess(res, {
      statusCode: 200,
      message: "নিউজটি সফলভাবে পাবলিশ করা হয়েছে",
      payload: { publishNews },
    });
  } catch (error) {
    next(
      createHttpError(
        "দুঃখিত এই মুহুর্তে নিউজটি পাবলিশ করা সম্ভব হচ্ছে না।আবার চেষ্টা করুন",
      ),
    );
  }
};

module.exports = newsPostController;
