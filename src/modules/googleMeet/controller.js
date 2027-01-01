const createHttpError = require("http-errors");
const { ACCESS } = require("../../lib/roles");
const { permits } = require("../../lib/permissions");
const sendPushNotification = require("../../Controller/Notification/pushNotification");

const {
  googleMeetLink,
} = require("../../Dbconfig/DatabaseConfig");


// ======================================================
// CREATE OR UPDATE GOOGLE MEET
// ======================================================

const googleMeetCreateUpdateController = async (
  req,
  res,
  next
) => {
  try {
    const {
      title,
      meetLink,
      password,
      meetingTime,
      meetingDate,
    } = req.body;

    // ============================================
    // VALIDATION
    // ============================================

    if (
      !title ||
      !meetLink ||
      !meetingTime ||
      !meetingDate
    ) {
      throw createHttpError(
        400,
        "Title, Meet Link, Meeting Time and Date are required"
      );
    }

    // ============================================
    // DATA OBJECT
    // ============================================

    const dataValues = {
      title,
      meetLink,
      password: password || "",
      meetingTime,
      meetingDate,
      updatedAt: new Date(),
    };

    // ============================================
    // UPSERT (ONLY ONE DOCUMENT)
    // ============================================

    const result =
      await googleMeetLink.findOneAndUpdate(
        {}, // always update single document
        {
          $set: dataValues,

          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        {
          upsert: true,
          returnDocument: "after",
        }
      );

    // ============================================
    // PUSH NOTIFICATION
    // ============================================

    try {
      await sendPushNotification({
        title:title ||  `নতুন মিটিং আপডেট`,
        description:
          "মিটিং দেখতে অ্যাপ ওপেন করুন",
        deepLink: "rbc://meeting",
      });
    } catch (error) {
      console.log(
        "Push Notification Error:",
        error
      );
      if (typeof res !== "undefined" && res && !res.headersSent) res.status(500).send({ success: false, message: "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন" });
  }

    // ============================================
    // RESPONSE
    // ============================================

    return res.status(200).json({
      success: true,
      message:
        "Google Meet information updated successfully",

      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ======================================================
// GET GOOGLE MEET
// ======================================================

const googleMeetGetController = async (
  req,
  res,
  next
) => {
  try {
    const meeting =
      await googleMeetLink.findOne({});

    if (!meeting) {
      throw createHttpError(
        404,
        "কোনো মিটিং পাওয়া যায় নি"
      );
    }

    // পাসওয়ার্ড শুধু মিটিং যিনি পরিচালনা করেন তাঁর জন্য; অ্যাপ এটি দেখায় না
    const manages =
      req.user &&
      (ACCESS.admin.includes(req.user.role) ||
        permits(req.user.permissions || [], "POST", "/api/v1/google-meet"));
    const { password, ...open } = meeting;

    return res.status(200).json({
      success: true,
      data: manages ? meeting : open,
    });
  } catch (error) {
    next(error);
  }
};

// ======================================================
// DELETE GOOGLE MEET
// ======================================================

const googleMeetController = {
  googleMeetCreateUpdateController,
  googleMeetGetController,
};

module.exports = googleMeetController;