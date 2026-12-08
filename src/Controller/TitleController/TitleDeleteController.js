const { ObjectId } = require("mongodb");
const { handleSuccess } = require("../../Services/SuccessError");
const { titleModel } = require("../../Dbconfig/DatabaseConfig");

const titleDeleteController = async (req, res, next) => {
  try {
    const email = req?.decoded?.email;
    if (!email) {
      return res.status(401).send({ success: false, message: "অনুমতি নেই বা তথ্য অসম্পূর্ণ" });
    }
    const id = req.params.id;
    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ success: false, message: "সঠিক আইডি দিন" });
    }
    // প্রথম টাইটেলটি প্রণামী পেজের শিরোনাম: এডিট করা যায়, মোছা যায় না।
    // GET যে ক্রমে দেয় (find()), সেই ক্রমের প্রথমটি।
    const [first] = await titleModel.find().limit(1).toArray();
    if (first && String(first._id) === String(id)) {
      return res.status(403).send({ success: false, message: "প্রথম টাইটেলটি প্রণামী পেজের শিরোনাম, এটি মোছা যাবে না — শুধু এডিট করা যাবে" });
    }
    const deleteValue = await titleModel.findOneAndDelete({
      _id: new ObjectId(id),
    });
    return handleSuccess(res, {
      statusCode: 200,
      message: "সফলভাবে তথ্যটি ডিলেট করা হয়েছে",
      payload: { deleteValue },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = titleDeleteController;
