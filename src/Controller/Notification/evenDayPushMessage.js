const { defaultNotificationImage } = require("../../secret");
const { notification, EventsModel } = require("../../Dbconfig/DatabaseConfig");
const { buildMessage, sendMessages } = require("../../lib/push");
const { dhakaDay, weekday, longDate } = require("../../lib/dhaka");

const deleteOldEvents = async () => {
  try {
    const { deletedCount } = await EventsModel.deleteMany({ date: { $lt: dhakaDay() } });
    console.log(`${deletedCount} old events deleted`);
  } catch (error) {
    console.log("Delete old events error:", error);
  }
};

const textFor = (event, type) =>
  type === "today"
    ? {
        title: `আজ ${weekday()} • ${event.title}`,
        body: `আজ ${event.title} ${event.subtitle || ""} আপনার দিনটি হোক শুভ, মঙ্গলময় ও আনন্দে ভরা`,
      }
    : {
        title: `আগামীকাল ${event.title}`,
        body: `এই বিশেষ দিনের
প্রতিটি মুহূর্ত হয়ে উঠুক অর্থপূর্ণ, সুন্দর ও অনুভূতিতে ভরা।
মানুষের মাঝে সম্পর্ক, ভালোবাসা ও সম্প্রীতির বন্ধন আরও গভীর হোক`,
      };

const notifyEvent = async (event, type, users) => {
  const { title, body } = textFor(event, type);
  const { results } = await sendMessages(
    users.map((u) => buildMessage({ token: u.token, title: u.name ? `${u.name}, ${title}` : title, body, image: defaultNotificationImage })),
  );
  return { event: event.title, results: results.map((r, i) => ({ name: users[i].name, ...r })) };
};

/** GET /api/v1/events-message: আজ ও আগামীকালের অনুষ্ঠানের খবর সবাইকে (দিনে একবার, cron থেকে)। */
const sendDailyEventNotifications = async (req, res) => {
  try {
    await deleteOldEvents();
    const today = dhakaDay();
    const tomorrow = dhakaDay(1);
    const users = (await notification.find({}).toArray()).filter((u) => u.token);
    const [todayEvents, tomorrowEvents] = await Promise.all([
      EventsModel.find({ date: today }).toArray(),
      EventsModel.find({ date: tomorrow }).toArray(),
    ]);

    const todayResults = [];
    for (const event of todayEvents) todayResults.push(await notifyEvent(event, "today", users));
    const tomorrowResults = [];
    for (const event of tomorrowEvents) tomorrowResults.push(await notifyEvent(event, "tomorrow", users));

    return res.status(200).json({
      success: true,
      message: "Event notifications completed",
      todayDate: longDate(new Date(`${today}T06:00:00Z`)),
      tomorrowDate: longDate(new Date(`${tomorrow}T06:00:00Z`)),
      todayEventsCount: todayEvents.length,
      tomorrowEventsCount: tomorrowEvents.length,
      todayEvents,
      tomorrowEvents,
      todayResults,
      tomorrowResults,
    });
  } catch (error) {
    console.log("sendDailyEventNotifications error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

module.exports = sendDailyEventNotifications;
