const createHttpError = require("http-errors");
const sendChatNotification = require("./chatNotification");
const { clientUrl } = require("../../secret");

const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
// সবার দৈনিক পঞ্জিকার টপিক: চ্যাট থেকে এখানে পাঠানো যায় না
const RESERVED_ROOMS = new Set(["panjika-daily"]);
const safeLink = (link) => (link.startsWith("rbc://") || link === clientUrl || link.startsWith(`${clientUrl}/`) ? link : undefined);

const chatNotificationController = async (req, res, next) => {
  try {
    const message = text(req.body?.message, 1000);
    const senderId = text(req.body?.senderId, 200);
    const room = text(req.body?.room, 200) || "group_chat";
    if (!message || !senderId) throw createHttpError(400, "message and senderId required");
    if (!/^[a-zA-Z0-9-_.~%]+$/.test(room) || RESERVED_ROOMS.has(room)) throw createHttpError(400, "room সঠিক নয়");

    const result = await sendChatNotification({
      title: text(req.body?.title, 120) || undefined,
      message,
      room,
      senderId,
      // নাম আসে লগইন করা অ্যাকাউন্ট থেকে, অন্যের নামে বার্তা পাঠানো যায় না
      senderName: text(req.user.name, 80) || text(req.body?.senderName, 80),
      deepLink: safeLink(text(req.body?.deepLink, 500)),
    });
    if (!result.success) {
      console.error("chat notification failed:", result.error);
      return res.status(500).json({ success: false, message: "Notification failed" });
    }
    return res.status(200).json({ success: true, message: "Chat notification sent", data: result.response });
  } catch (error) {
    next(error);
  }
};

module.exports = chatNotificationController;
