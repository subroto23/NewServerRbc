const createHttpError = require("http-errors");

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";
const MAX_AMOUNT = 100000000;

const toEnglishDigits = (value) =>
  String(value ?? "").replace(/[০-৯]/g, (digit) => BANGLA_DIGITS.indexOf(digit));

/** Parses "১,২০০", "1200", 1200.5 → 1200.5. Rejects anything else. */
const parseAmount = (value, { allowZero = false, field = "টাকার পরিমাণ" } = {}) => {
  const text = toEnglishDigits(value).replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw createHttpError(400, `${field} সঠিক সংখ্যায় লিখুন`);
  }
  const amount = Number(text);
  if ((!allowZero && amount <= 0) || amount > MAX_AMOUNT) {
    throw createHttpError(400, `${field} সঠিক নয়`);
  }
  return amount;
};

/** Stored values are a mix of strings ("000") and numbers; read them safely. */
const toNumber = (value) => {
  const n = Number(toEnglishDigits(value).replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

const round2 = (n) => Math.round(n * 100) / 100;

const cleanText = (value, max = 300) =>
  typeof value === "string" ? value.replace(/[<>]/g, "").trim().slice(0, max) : "";

const isoDate = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text))) return text;
  // Today in Bangladesh time.
  return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
};

module.exports = { parseAmount, toNumber, round2, cleanText, isoDate, toEnglishDigits };
