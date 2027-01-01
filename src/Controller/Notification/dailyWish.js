const { defaultNotificationImage } = require("../../secret");
const { notification } = require("../../Dbconfig/DatabaseConfig");
const { buildMessage, sendMessages } = require("../../lib/push");
const { weekday, longDate, dayOfYear } = require("../../lib/dhaka");

/** সকাল ও সন্ধ্যার শুভেচ্ছা: title(user, বার, তারিখ) আর দিনের হিসাবে একটি বার্তা। */
const dailyWish = ({ wishes, title }) => async (req, res) => {
  try {
    const users = (await notification.find({}).toArray()).filter((u) => u.token);
    if (!users.length) return res.status(200).json({ success: false, message: "No users found" });

    const body = wishes[dayOfYear() % wishes.length];
    const day = weekday();
    const date = longDate();
    const { results } = await sendMessages(
      users.map((u) => buildMessage({ token: u.token, title: title(u, day, date), body, image: defaultNotificationImage })),
    );
    const failedUsers = results.flatMap((r, i) => (r.success ? [] : [{ name: users[i].name, reason: r.error }]));
    return res.status(200).json({
      success: true,
      totalUsers: users.length,
      successCount: users.length - failedUsers.length,
      failCount: failedUsers.length,
      failedUsers,
    });
  } catch (error) {
    console.error("daily wish error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

module.exports = dailyWish;
