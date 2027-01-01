/**
 * তহবিলের "কারা দেখবেন" স্তর। ওয়েবসাইটের VISIBILITY তালিকার (src/Components/fund/common.jsx) সাথে মেলে।
 *
 *   public   কর্মসূচির খোলা পাতা সবার জন্য; টাকার হিসাব লগইন করা সদস্যদের (ক্লাব ও গ্রামবাসী)
 *   members  টাকার হিসাব লগইন করা সদস্যদের; খোলা পাতা বন্ধ
 *   club     শুধু ক্লাবের সদস্য, মডারেটর ও অ্যাডমিন
 *   leaders  শুধু মডারেটর ও অ্যাডমিন
 *   team     শুধু এই তহবিলের ম্যানেজার ও সহকারী
 *
 * টিম ও সাইটের অ্যাডমিন সব স্তরেই দেখেন। অচেনা বা ফাঁকা মান কখনো খোলা ধরা হয় না, "team" ধরা হয়।
 */
const createHttpError = require("http-errors");
const { ACCESS } = require("../../lib/roles");

/** স্তর -> টিমের বাইরে কোন রোলের মানুষ টাকার হিসাব দেখেন */
const VIEWERS = new Map([
  ["public", ACCESS.contributors],
  ["members", ACCESS.contributors],
  ["club", ACCESS.members],
  ["leaders", ACCESS.cadaManagers],
  ["team", []],
]);
const LEVELS = [...VIEWERS.keys()];

/** অনুরোধে পাঠানো মান যাচাই: অচেনা হলে চুপচাপ বদলে না দিয়ে ফেরত দেওয়া হয়। */
const readLevel = (v) => {
  if (!VIEWERS.has(v)) throw createHttpError(400, "“কারা দেখবেন” সঠিকভাবে বাছুন");
  return v;
};

/** টিমের বাইরে এই রোল কি এই তহবিলের টাকার হিসাব দেখতে পারে। */
const roleCanView = (event, role) => (VIEWERS.get(event?.visibility) || []).includes(role);

/** লগইন ছাড়া কর্মসূচি/কমিটির পাতা দেখা যায় কি না (টাকার হিসাব নয়)। */
const isOpenPage = (event) => event?.visibility === "public";

module.exports = { LEVELS, readLevel, roleCanView, isOpenPage };
