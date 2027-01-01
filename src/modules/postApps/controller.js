const createHttpError = require("http-errors");
const { postAppsCollection } = require("../../Dbconfig/DatabaseConfig");
const { ObjectId } = require("mongodb");
const { cleanText } = require("../../lib/money");
const publicPost = require("../../lib/publicPost");
const sendPushNotification = require("../../Controller/Notification/pushNotification");

const appPostCreateController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const { post, image, creatorImage } = req.body;
    // নাম আসে অ্যাকাউন্ট থেকে, অন্যের নামে পোস্ট করা যায় না
    const creatorName = req.user.name || cleanText(req.body.creatorName, 80);
    if ([post, image, creatorImage].some((v) => v != null && typeof v !== "string")) {
      return res.status(400).send({ success: false, message: "পোস্টের তথ্য সঠিক নয়" });
    }
    const dataValues = {
      date: new Date(),
      post,
      image,
      creatorName,
      creatorImage,
      email,
    };
    const appPostValue = await postAppsCollection.insertOne(dataValues);

    //send push notification
    try {
      await sendPushNotification({
        title: `${creatorName} পোস্ট করেছেন`,
        description: post || `পোস্টটি দেখতে অ্যাপ ওপেন করুন`,
        deepLink: "",
        imageLink: image || creatorImage || "",
      });
    } catch (error) {
      console.log(error);
      if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }
    return res.status(200).send(appPostValue);
  } catch (error) {
    next(
      createHttpError(
        "দুঃখিত এই মুহুর্তে পোস্টটি পাবলিশ করা সম্ভব হচ্ছে না।আবার চেষ্টা করুন",
      ),
    );
  }
};

const appPostAllGetController = async (req, res, next) => {
  try {
    const appPost = await postAppsCollection.find().toArray();
    appPost.reverse();

    if (!appPost) {
      throw createHttpError(404, "এই মুহুর্তে ডাটাবেজে কোনো পোস্ট নেই");
    }
    return res.status(200).send(appPost.map((p) => publicPost(p, req.user?.email)));
  } catch (error) {
    next(error);
  }
};

const appPostIdBasedController = async (req, res, next) => {
  try {
    const id = req.params.id;
    // newsDetails
    const appPostsDetails = await postAppsCollection.findOne({
      _id: new ObjectId(id),
    });
    if (!appPostsDetails) {
      throw createHttpError(404, "পোস্টটি খুজে পাওয়া যায় নি");
    }

    return res.status(200).send(publicPost(appPostsDetails, req.user?.email));
  } catch (error) {
    next(error);
  }
};

const appPostDeleteController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const id = req.params.id;
    const deleteValue = await postAppsCollection.findOneAndDelete({
      _id: new ObjectId(id),
    });
    return res.status(200).send(publicPost(deleteValue, email));
  } catch (error) {
    next(error);
  }
};

const appPostUserGetController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    const posts = await postAppsCollection.find({ email }).toArray();
    posts.reverse();
    return res.status(200).send(posts.map((p) => publicPost(p, email)));
  } catch (error) {
    next(error);
  }
};

const appPostController = {
  appPostCreateController,
  appPostAllGetController,
  appPostIdBasedController,
  appPostDeleteController,
  appPostUserGetController,
};

module.exports = appPostController;
