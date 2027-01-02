const admin = require("./firebaseAdmin");
const { notification } = require("../Dbconfig/DatabaseConfig");
const { clientUrl } = require("../secret");

const BATCH = 500; // FCM একবারে সর্বোচ্চ এতটি বার্তা নেয়
const MAX_TITLE = 120;
const MAX_BODY = 260; // পুরো বার্তার সীমা ৪ KB; বাংলা এক অক্ষরে ৩ বাইট, আর লেখা দুবার যায়
const APP_CHANNEL = "rbc_high_importance_channel"; // অ্যাপের নোটিফিকেশন চ্যানেলের নাম

const ICON = "https://i.postimg.cc/PJz9NKYQ/Notification-App-Logo-(96-x-96-px).png";
const BADGE = "https://i.postimg.cc/PqgR40MQ/Notification-App-Logo-(96-x-96-px)-(72-x-72-px)-(48-x-48-px).png";

/** HTML বাদ দিয়ে ছোট সাধারণ লেখা। */
const plain = (value, max) => {
  const text = String(value ?? "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[^\S\n]+/g, " ")
    .trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
};

// ছবি শুধু ছোট https ঠিকানা হলে; data: URL বা অনেক লম্বা ঠিকানায় পুরো বার্তাই আটকে যেত
const imageUrl = (value) => (typeof value === "string" && /^https:\/\//.test(value) && value.length <= 500 ? value : "");

/**
 * একটি ডিভাইসের FCM বার্তা। tag: একই tag-এর নতুন বার্তা আগেরটির জায়গায় বসে, জমে না।
 * personal: যে ফোনে লক থাকা অবস্থায় ব্যক্তিগত লেখা লুকানো, সেখানে লেখাটি ঢাকা থাকে।
 */
const buildMessage = ({ token, title, body, deepLink = "", image = "", tag = "", personal = false }) => {
  const t = plain(title, MAX_TITLE) || "রূপসী বাংলা ক্লাব";
  const b = plain(body, MAX_BODY);
  const img = imageUrl(image);
  return {
    token,
    notification: { title: t, body: b, ...(img ? { imageUrl: img } : {}) },
    data: { title: t, description: b, deepLink: deepLink || "", imageLink: img },
    android: { priority: "high", notification: { sound: "default", channelId: APP_CHANNEL, ...(tag ? { tag } : {}), ...(personal ? { visibility: "private" } : {}) } },
    apns: { payload: { aps: { sound: "default" } } },
    webpush: {
      headers: { Urgency: "high" },
      notification: { icon: ICON, badge: BADGE, ...(tag ? { tag, renotify: true } : {}) },
      fcmOptions: { link: /^https:\/\//.test(deepLink) ? deepLink : clientUrl },
    },
  };
};

const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);

/**
 * অনেক বার্তা একসাথে পাঠায় (৫০০টি করে)। আগে একজন একজন করে থেমে থেমে যেত, তাই সার্ভারের
 * সময় ফুরিয়ে তালিকার শেষের লোকেরা পেত না। ফল আসে একই ক্রমে: [{ success, error? }]।
 */
const sendMessages = async (messages) => {
  const results = [];
  const dead = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const part = messages.slice(i, i + BATCH);
    let responses;
    try {
      ({ responses } = await admin.messaging().sendEach(part));
    } catch (error) {
      // একটি ভাগ আটকালেও বাকিরা পাবে
      responses = part.map(() => ({ success: false, error }));
    }
    responses.forEach((r, k) => {
      const code = r.error?.code;
      if (DEAD.has(code)) dead.push(part[k].token);
      results.push({ success: r.success, ...(r.success ? {} : { error: code || r.error?.message || "failed" }) });
    });
  }
  // যে ফোন থেকে অ্যাপ বা অনুমতি সরানো হয়েছে, তার টোকেন আর কখনো কাজ করে না
  if (dead.length) await notification.deleteMany({ token: { $in: dead } });
  const failed = results.filter((r) => !r.success);
  console.log(`push: ${results.length - failed.length}/${results.length} sent${failed.length ? `, errors: ${[...new Set(failed.map((f) => f.error))].join(", ")}` : ""}`);
  return { results, removed: dead.length };
};

module.exports = { buildMessage, sendMessages, APP_CHANNEL };
