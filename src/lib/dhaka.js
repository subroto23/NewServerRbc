// সার্ভারের ঘড়ি UTC; "আজ" মানে সব জায়গায় বাংলাদেশের আজ।
const TZ = "Asia/Dhaka";
const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** "2027-01-05"; offset 1 = আগামীকাল (বাংলাদেশে দিন সব সময় ২৪ ঘণ্টা)। */
const dhakaDay = (offset = 0, now = new Date()) => ymd.format(new Date(now.getTime() + offset * 86400000));

const weekday = (now = new Date()) => new Intl.DateTimeFormat("bn-BD", { timeZone: TZ, weekday: "long" }).format(now);
const longDate = (now = new Date()) => new Intl.DateTimeFormat("bn-BD", { timeZone: TZ, year: "numeric", month: "long", day: "numeric" }).format(now);

/** বছরের কততম দিন (১ থেকে) */
const dayOfYear = (now = new Date()) => {
  const day = dhakaDay(0, now);
  return Math.round((Date.parse(day) - Date.parse(`${day.slice(0, 4)}-01-01`)) / 86400000) + 1;
};

module.exports = { dhakaDay, weekday, longDate, dayOfYear };
