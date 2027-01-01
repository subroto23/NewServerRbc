const { EventsModel } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");

const getEventController = async (req, res, next) => {
  try {
    // ই-মেইল ব্যক্তিগত তথ্য: খোলা তালিকায় যায় না
    const event = await EventsModel.find({}, { projection: { email: 0 } }).toArray();
    return handleSuccess(res, {
      message: "সফলভাবে তথ্য পাওয়া গিয়েছে",
      payload: { event },
    });
  } catch (error) {
    next(error);
  }
};
module.exports = { getEventController };
