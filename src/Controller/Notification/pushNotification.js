const { defaultNotificationImage } = require("../../secret");
const { notification } = require("../../Dbconfig/DatabaseConfig");
const { buildMessage, sendMessages } = require("../../lib/push");

/** নিবন্ধিত সব ডিভাইসে একই বার্তা। কখনো throw করে না; ফল success ও গণনায়। */
const sendPushNotification = async ({
  title = "Rupashi Bangla Club",
  description = "New Notification",
  deepLink = "rbc://meeting",
  imageLink = defaultNotificationImage,
}) => {
  try {
    const rows = await notification.find({}, { projection: { token: 1 } }).toArray();
    const tokens = [...new Set(rows.map((r) => r.token).filter(Boolean))];
    if (!tokens.length) return { success: false, message: "No valid tokens found" };

    const { results, removed } = await sendMessages(tokens.map((token) => buildMessage({ token, title, body: description, deepLink, image: imageLink })));
    const successCount = results.filter((r) => r.success).length;
    return {
      success: successCount > 0,
      message: successCount ? "Notification sent successfully" : "Failed to send notification",
      totalTokens: tokens.length,
      successCount,
      failureCount: tokens.length - successCount,
      invalidTokensRemoved: removed,
    };
  } catch (error) {
    console.error("Push Notification Error:", error);
    return { success: false, message: "Failed to send notification", error: error.message };
  }
};

module.exports = sendPushNotification;
