const { ObjectId } = require("mongodb");
const { handleSuccess } = require("../../Services/SuccessError");
const { NewsModel } = require("../../Dbconfig/DatabaseConfig");
const cleanHtml = require("../../lib/cleanHtml");
const { keepVersion } = require("../../modules/trash/store");

const newsUpdateController = async (req, res, next) => {
  try {
    const { title, details, image, metaImage } = req?.body || {};
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const id = req?.params?.id;
    const filter = { _id: new ObjectId(id) };
    const isUrl = (v) => typeof v === "string" && /^https?:\/\//.test(v);
    const fields = { updatedAt: new Date() };
    if (typeof title === "string" && title.trim()) fields.title = title.trim();
    if (typeof details === "string") fields.details = cleanHtml(details);
    // A new picture chosen in the editor (it used to be dropped silently).
    if (isUrl(image)) fields.image = image;
    if (isUrl(metaImage)) fields.metaImage = metaImage;
    const update = { $set: fields };
    const options = { new: true };
    await keepVersion(NewsModel, await NewsModel.findOne(filter));
    const Updated = await NewsModel.updateOne(filter, update, options);
    return handleSuccess(res, {
      statusCode: 201,
      message: "আপডেট করা হয়েছে",
      payload: { Updated },
    });
  } catch (error) {
    next(error);
  }
};
module.exports = newsUpdateController;
