const {
  earnsCollection,
  spendCollection,
} = require("../../Dbconfig/DatabaseConfig");
// pdfkit is loaded only when a PDF is requested. On newer Node versions its
// ESM dependency (fontkit) cannot be require()d at startup, which used to
// crash the whole server; import() works everywhere.
const loadPdfKit = async () => {
  try {
    return require("pdfkit");
  } catch {
    const mod = await import("pdfkit");
    return mod.default || mod;
  }
};
const path = require("path");

/*
 * আয়-ব্যয়ের হিসাব (PDF)
 *   ?cat=rbc      -> শুধু ক্লাবের হিসাব (ব্যাংকে জমা ক্লাবের অংশ ধরা হয়)
 *   ?cat=village  -> শুধু গ্রামের হিসাব
 *   (না দিলে)     -> ক্লাব ও গ্রাম মিলিয়ে
 * ক্রম: প্রচ্ছদ → আয় (ধরন অনুযায়ী) → ব্যয় (ধরন অনুযায়ী) → ব্যাংকে জমা → সারাংশ
 */
const BN = "০১২৩৪৫৬৭৮৯";
const bn = (v) => String(v ?? "").replace(/\d/g, (d) => BN[d]);
const num = (v) => Number(String(v ?? "").replace(/[^\d.-]/g, "")) || 0;
const taka = (v) => {
  const n = Math.round(num(v));
  const s = String(Math.abs(n));
  const last = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${n < 0 ? "−" : ""}${bn(rest ? `${rest},${last}` : last)} টাকা`;
};
const MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
const bnDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${bn(+m[3])} ${MONTHS[+m[2] - 1]} ${bn(m[1])}` : bn(iso || "");
};
const CATS = { rbc: "ক্লাবের", village: "গ্রামের", all: "ক্লাব ও গ্রামের" };
const IN_T = { cada: "মাসিক চাঁদা", dhak: "ঢাকের দক্ষিণা", jomi: "জমি লিজ বাবদ", extraPujaMoney: "পূজার অতিরিক্ত অর্থ", pujaCada: "পূজার চাঁদা", others: "অন্যান্য" };
const EX_T = { bidhut: "বিদ্যুৎ বিল", tv: "টিভি মেরামত", onudan: "অনুদান", festival: "উৎসব আয়োজন", others: "অন্যান্য" };
const IN_ORDER = ["cada", "dhak", "jomi", "extraPujaMoney", "pujaCada"];
const EX_ORDER = ["bidhut", "tv", "onudan", "festival"];

// ধরন অনুযায়ী ভাগ: নির্দিষ্টগুলো আগে, তারপর হাতে লেখা নতুন ধরন, শেষে অন্যান্য
const groupBy = (rows, order, labels) => {
  const g = {};
  rows.forEach((r) => {
    const t = typeof r.type === "string" && r.type.trim() ? r.type.trim() : "others";
    (g[t] = g[t] || []).push(r);
  });
  const keys = [...order.filter((k) => g[k]), ...Object.keys(g).filter((k) => !order.includes(k) && k !== "others").sort(), ...(g.others ? ["others"] : [])];
  return keys.map((k) => ({ key: k, label: labels[k] || k, rows: g[k] }));
};

const getAllEarnPdfGenerator = async (req, res) => {
  try {
    const cat = ["rbc", "village"].includes(req.query.cat) ? req.query.cat : "all";
    const isBank = (s) => s.type === "bank" || s.catagory === "bank";
    const inCat = (r) => cat === "all" || r.catagory === cat;
    const [earnAll, spendAll] = await Promise.all([earnsCollection.find().toArray(), spendCollection.find().toArray()]);
    const byDate = (f) => (a, b) => String(a[f] || "").localeCompare(String(b[f] || ""));
    const earnings = earnAll.filter(inCat).sort(byDate("earnDate"));
    // ব্যাংকে জমা ক্লাবের টাকা থেকে হয়, তাই "ক্লাব" বাছলে সেটাও আসে
    const spendings = spendAll.filter((s) => !isBank(s) && inCat(s)).sort(byDate("spendDate"));
    const deposits = spendAll.filter((s) => isBank(s) && (cat === "all" || cat === "rbc" || s.catagory === cat)).sort(byDate("spendDate"));

    const PDFDocument = await loadPdfKit();
    const doc = new PDFDocument({ size: "A4", margins: { top: 56, bottom: 64, left: 54, right: 54 }, bufferPages: true });
    doc.registerFont("Bangla", path.join(__dirname, "../../../fonts/NotoSansBengali-VariableFont_wdth,wght.ttf"));
    doc.font("Bangla");

    const fileTitle = `${CATS[cat]} আয়-ব্যয়ের হিসাব`;
    const dates = [...earnings.map((e) => e.earnDate), ...spendings.map((s) => s.spendDate), ...deposits.map((s) => s.spendDate)].filter((d) => /^\d{4}-\d{2}-\d{2}/.test(String(d || ""))).sort();
    const range = dates.length ? `${bnDate(dates[0])} থেকে ${bnDate(dates[dates.length - 1])}` : "কোনো লেনদেন নেই";
    const made = new Intl.DateTimeFormat("bn-BD", { timeZone: "Asia/Dhaka", day: "numeric", month: "long", year: "numeric" }).format(new Date());

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="accounts-${cat}.pdf"; filename*=UTF-8''${encodeURIComponent(fileTitle)}.pdf`);
    doc.pipe(res);

    const L = doc.page.margins.left;
    const W = doc.page.width - L - doc.page.margins.right; // ৪৮৭
    const BOTTOM = doc.page.height - doc.page.margins.bottom;
    const C = { brand: "#2a2185", ink: "#1c1b29", muted: "#6b6880", line: "#d9d6ea", zebra: "#f6f5fc", green: "#1f7a45", red: "#b42318", gold: "#b7791f" };
    let y = doc.page.margins.top;
    const newPage = () => { doc.addPage(); y = doc.page.margins.top; };
    const need = (h) => { if (y + h > BOTTOM) newPage(); };
    const text = (t, x, yy, o = {}) => doc.fillColor(o.color || C.ink).fontSize(o.size || 11).text(String(t ?? ""), x, yy, { lineBreak: o.wrap !== false, ...o });

    // বড় অংশের শিরোনাম (আয় / ব্যয় / সারাংশ): নতুন পাতায়
    const part = (title, sub, color) => {
      newPage();
      doc.rect(L, y, W, 54).fill(color || C.brand);
      text(title, L, y + 12, { size: 20, color: "#ffffff", width: W, align: "center" });
      y += 54 + 10;
      if (sub) { text(sub, L, y, { size: 10.5, color: C.muted, width: W, align: "center" }); y += 22; }
      y += 14;
    };
    // একটি ধরনের টেবিল
    const COLS = [
      { k: "date", label: "তারিখ", w: 118 },
      { k: "name", label: "নাম", w: 112 },
      { k: "details", label: "বিবরণ", w: 156 },
      { k: "amount", label: "পরিমাণ", w: W - 118 - 112 - 156, right: true },
    ];
    const PAD = 7;
    const tableHead = () => {
      doc.rect(L, y, W, 26).fill("#ecebf8");
      let x = L;
      COLS.forEach((c) => { text(c.label, x + PAD, y + 7, { size: 10, color: C.brand, width: c.w - PAD * 2, align: c.right ? "right" : "left" }); x += c.w; });
      y += 26;
    };
    const table = (heading, rows, pick, color) => {
      need(70);
      text(heading, L, y, { size: 14, color: color || C.brand });
      y += 24;
      tableHead();
      rows.forEach((r, i) => {
        const v = pick(r);
        doc.fontSize(10.5);
        // সারির উচ্চতা: যে ঘরের লেখা সবচেয়ে লম্বা (তারিখ, নাম বা বিবরণ)
        const hOf = (t, c) => doc.heightOfString(t, { width: COLS[c].w - PAD * 2 }) + PAD * 2;
        const h = Math.max(28, hOf(bnDate(v.date), 0), hOf(v.name || "—", 1), hOf(v.details || "—", 2));
        if (y + h > BOTTOM) { newPage(); text(`${heading} (আগের পাতার পর)`, L, y, { size: 11, color: C.muted }); y += 20; tableHead(); }
        if (i % 2) doc.rect(L, y, W, h).fill(C.zebra);
        let x = L;
        const cells = { date: bnDate(v.date), name: v.name || "—", details: v.details || "—", amount: taka(v.amount) };
        COLS.forEach((c) => { text(cells[c.k], x + PAD, y + PAD, { size: 10.5, width: c.w - PAD * 2, align: c.right ? "right" : "left" }); x += c.w; });
        doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(0.5).strokeColor(C.line).stroke();
        y += h;
      });
      const total = rows.reduce((t, r) => t + num(pick(r).amount), 0);
      doc.rect(L, y, W, 30).fill("#fff8e6");
      text(`মোট (${bn(rows.length)}টি)`, L + PAD, y + 8, { size: 11.5, width: 300 });
      text(taka(total), L + PAD, y + 8, { size: 11.5, width: W - PAD * 2, align: "right", color: color || C.brand });
      y += 30 + 30; // টেবিলের পরে বেশ খানিকটা ফাঁকা
      return total;
    };
    const line = (label, value, o = {}) => {
      need(30);
      if (o.box) doc.rect(L, y - 6, W, 32).fill(o.box);
      text(label, L + 12, y, { size: o.size || 12.5, color: o.color || C.ink, width: W - 200 });
      text(value, L + 12, y, { size: o.size || 12.5, color: o.color || C.ink, width: W - 24, align: "right" });
      y += o.gap || 28;
    };
    const rule = () => { doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.8).strokeColor(C.line).stroke(); y += 14; };

    // ১) প্রচ্ছদ
    text("রূপসী বাংলা ক্লাব", L, 210, { size: 30, color: C.brand, width: W, align: "center" });
    text("কাদিরদী, বোয়ালমারী, ফরিদপুর · স্থাপিত ২০১৫", L, 258, { size: 12, color: C.muted, width: W, align: "center" });
    doc.moveTo(L + 120, 300).lineTo(L + W - 120, 300).lineWidth(1.5).strokeColor(C.gold).stroke();
    text(fileTitle, L, 330, { size: 24, width: W, align: "center" });
    text(`হিসাবের সময়: ${range}`, L, 380, { size: 12, color: C.muted, width: W, align: "center" });
    text(`তৈরির তারিখ: ${made}`, L, 404, { size: 12, color: C.muted, width: W, align: "center" });
    text("এই হিসাবে আছে: ১. আয়  ২. ব্যয়  ৩. সারাংশ", L, 470, { size: 12, width: W, align: "center" });

    // ২) আয়
    const inGroups = groupBy(earnings, IN_ORDER, IN_T);
    part(`${CATS[cat]} আয়`, `${bn(earnings.length)}টি আয়ের হিসাব, ধরন অনুযায়ী সাজানো`, C.brand);
    const inTotals = [];
    if (!inGroups.length) { text("এই সময়ে কোনো আয় নেই।", L, y, { size: 12, color: C.muted }); y += 30; }
    inGroups.forEach((g) => inTotals.push({ label: g.label, v: table(`${g.label} থেকে আয়`, g.rows, (e) => ({ date: e.earnDate, name: e.senderName, details: e.earnDetails, amount: e.earnValue }), C.brand) }));

    // ৩) ব্যয়
    const exGroups = groupBy(spendings, EX_ORDER, EX_T);
    part(`${CATS[cat]} ব্যয়`, `${bn(spendings.length)}টি ব্যয়ের হিসাব, ধরন অনুযায়ী সাজানো`, "#a8322d");
    const exTotals = [];
    if (!exGroups.length) { text("এই সময়ে কোনো ব্যয় নেই।", L, y, { size: 12, color: C.muted }); y += 30; }
    exGroups.forEach((g) => exTotals.push({ label: g.label, v: table(`${g.label} বাবদ ব্যয়`, g.rows, (s) => ({ date: s.spendDate, name: s.spenderName, details: s.spendDetails, amount: s.spendValue }), C.red) }));
    let bankTotal = 0;
    if (deposits.length) bankTotal = table("ব্যাংকে জমা (খরচ নয়, সঞ্চয়)", deposits, (s) => ({ date: s.spendDate, name: s.spenderName, details: s.spendDetails, amount: s.spendValue }), "#0e7490");

    // ৪) সারাংশ
    const totalIn = inTotals.reduce((t, x) => t + x.v, 0);
    const totalEx = exTotals.reduce((t, x) => t + x.v, 0);
    part("সারাংশ", `${CATS[cat]} হিসাব · ${range}`, "#1f6b45");
    line("মোট আয়", taka(totalIn), { size: 14, color: C.brand, gap: 34 });
    line("মোট ব্যয়", taka(totalEx), { size: 14, color: C.red, gap: 34 });
    if (deposits.length) line("ব্যাংকে জমা", taka(bankTotal), { size: 14, color: "#0e7490", gap: 34 });
    y += 4;
    line(totalIn - totalEx >= 0 ? "উদ্বৃত্ত (আয় − ব্যয়)" : "ঘাটতি (আয় − ব্যয়)", taka(totalIn - totalEx), { size: 14, box: "#eef8f1", color: C.green, gap: 36 });
    if (deposits.length) line("হাতে নগদ (উদ্বৃত্ত − ব্যাংকে জমা)", taka(totalIn - totalEx - bankTotal), { size: 14, box: "#fff8e6", gap: 44 });
    else y += 10;

    const breakdown = (title, list, total, color) => {
      if (!list.length) return;
      need(60 + list.length * 26);
      text(title, L, y, { size: 13, color }); y += 26; rule();
      list.forEach((x) => line(`${x.label}`, `${taka(x.v)}  (${bn(total ? Math.round((x.v / total) * 100) : 0)}%)`, { size: 11.5, gap: 25 }));
      y += 18;
    };
    breakdown("আয় কোথা থেকে এসেছে", inTotals, totalIn, C.brand);
    breakdown("ব্যয় কোথায় হয়েছে", exTotals, totalEx, C.red);

    if (cat === "all") {
      const part2 = (c) => {
        const i = earnAll.filter((e) => e.catagory === c).reduce((t, e) => t + num(e.earnValue), 0);
        const x = spendAll.filter((s) => s.catagory === c && !isBank(s)).reduce((t, s) => t + num(s.spendValue), 0);
        return { i, x };
      };
      const club = part2("rbc"), vil = part2("village");
      need(200);
      text("ক্লাব ও গ্রাম আলাদা করে", L, y, { size: 13, color: C.brand }); y += 26; rule();
      [["ক্লাব", club], ["গ্রাম", vil]].forEach(([n, v]) => {
        line(`${n}: আয়`, taka(v.i), { size: 11.5, gap: 24 });
        line(`${n}: ব্যয়`, taka(v.x), { size: 11.5, gap: 24 });
        line(`${n}: ${v.i - v.x >= 0 ? "উদ্বৃত্ত" : "ঘাটতি"}`, taka(v.i - v.x), { size: 11.5, color: C.green, gap: 34 });
      });
    }

    // প্রতিটি পাতার নিচে: নাম, সময় ও পৃষ্ঠা নম্বর
    const pages = doc.bufferedPageRange();
    for (let i = pages.start; i < pages.start + pages.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // পাদটীকা নিচের মার্জিনে; নইলে pdfkit নতুন ফাঁকা পাতা খোলে
      const fy = doc.page.height - 42;
      doc.moveTo(L, fy - 8).lineTo(L + W, fy - 8).lineWidth(0.5).strokeColor(C.line).stroke();
      text(`রূপসী বাংলা ক্লাব · ${fileTitle}`, L, fy, { size: 8.5, color: C.muted, width: W / 2, lineBreak: false });
      text(`পৃষ্ঠা ${bn(i + 1)} / ${bn(pages.count)}`, L, fy, { size: 8.5, color: C.muted, width: W, align: "right", lineBreak: false });
    }
    doc.end();
  } catch (error) {
    console.error("PDF Generation Error:", error);
    if (!res.headersSent) res.status(500).send("Server Error");
  }
};

const csvOrPdfController = {
  getAllEarnPdfGenerator,
};

module.exports = csvOrPdfController;
// const {
//   earnsCollection,
//   spendCollection,
// } = require("../../Dbconfig/DatabaseConfig");

// const PDFDocument = require("pdfkit");
// const path = require("path");
// const fs = require("fs");

// // Get all Earn Values
// const getAllEarnPdfGenerator = async (req, res) => {
//   try {
//     const result = await earnsCollection.find().toArray();
//     const spendResult = await spendCollection.find().toArray();

//     const earnings = result.sort(
//       (a, b) => new Date(a.earnDate) - new Date(b.earnDate)
//     );

//     const spending = spendResult.sort(
//       (a, b) => new Date(a.spendDate) - new Date(b.spendDate)
//     );

//     const doc = new PDFDocument({
//       margin: 50,
//       size: "A4",
//       bufferPages: true,
//     });

//     // ✅ SAFE FONT LOAD
//     const fontPath = path.join(
//       __dirname,
//       "../../../fonts/NotoSansBengali-VariableFont_wdth,wght.ttf"
//     );

//     if (!fs.existsSync(fontPath)) {
//       throw new Error("Bangla font not found!");
//     }

//     doc.registerFont("Bangla", fontPath);
//     doc.font("Bangla");

//     // ✅ SAFE DATE RANGE
//     const getDateRange = (data) => {
//       if (!data.length) return { min: "-", max: "-" };
//       const dates = data.map((e) => new Date(e.earnDate));
//       return {
//         min: new Date(Math.min(...dates)).toLocaleDateString(),
//         max: new Date(Math.max(...dates)).toLocaleDateString(),
//       };
//     };

//     const { min, max } = getDateRange(earnings);

//     // ✅ CATEGORY TOTALS FIXED
//     const categoryTotals = {};
//     for (const entry of earnings) {
//       if (!categoryTotals[entry.catagory]) {
//         categoryTotals[entry.catagory] = 0;
//       }
//       categoryTotals[entry.catagory] += entry.earnValue;
//     }

//     res.setHeader("Content-Type", "application/pdf");
//     res.setHeader("Content-Disposition", "attachment; filename=earnings.pdf");

//     doc.pipe(res);

//     const tableStartX = 50;
//     let y = 50;

//     const drawHeader = () => {
//       doc.fontSize(16).text("রূপসী বাংলা ক্লাব", { align: "center" });
//       doc.fontSize(12).text("কাদিরদী, বোয়ালমারী, ফরিদপুর", {
//         align: "center",
//       });
//       doc.text("স্থাপিতঃ ২০১৫ ইং", { align: "center" }).moveDown(2);
//     };

//     const drawTableHeader = () => {
//       doc.fontSize(20).text("ক্লাব এবং গ্রামের হিসাব", {
//         align: "center",
//       });
//       y += 30;

//       doc
//         .fontSize(10)
//         .text(`হিসাব বিবরণ সীমা: ${min} থেকে ${max}`, {
//           align: "center",
//         });

//       y += 40;
//     };

//     const drawTypeBasedEarningsPages = () => {
//       const types = {
//         cada: "মাসিক চাঁদা থেকে আয়ঃ",
//         dhak: "ঢাকের দক্ষিণা থেকে আয়ঃ",
//         extraPujaMoney: "অতিরিক্ত অর্থ থেকে আয়ঃ",
//         jomi: "জমি লিজ বাবদ আয়ঃ",
//         others: "অন্যান্য আয়ঃ",
//       };

//       for (const [type, title] of Object.entries(types)) {
//         const entries = earnings.filter((e) => e.type === type);
//         if (!entries.length) continue;

//         doc.addPage();
//         y = 50;

//         doc.fontSize(14).text(title, { align: "center" });
//         y += 30;

//         for (const e of entries) {
//           const rowHeight = 25;

//           if (y + rowHeight > doc.page.height - 50) {
//             doc.addPage();
//             y = 50;
//           }

//           doc
//             .fontSize(10)
//             .text(
//               `${e.earnDate} | ${e.senderName} | ${e.earnDetails} | ${e.earnValue}`,
//               tableStartX,
//               y
//             );

//           y += rowHeight;
//         }

//         const total = entries.reduce((sum, e) => sum + e.earnValue, 0);
//         y += 20;
//         doc.fontSize(12).text(`মোট আয়ঃ ${total} টাকা`, 50, y);
//       }
//     };

//     const drawSummary = () => {
//       doc.addPage();
//       y = 50;

//       const totalEarn = earnings.reduce((sum, e) => sum + e.earnValue, 0);
//       const totalSpend = spending.reduce((sum, s) => sum + s.spendValue, 0);

//       doc.fontSize(14).text("সারসংক্ষেপ", { align: "center" });
//       y += 30;

//       doc.fontSize(12).text(`মোট আয়ঃ ${totalEarn} টাকা`, 50, y);
//       y += 20;
//       doc.text(`মোট ব্যয়ঃ ${totalSpend} টাকা`, 50, y);
//     };

//     // ✅ FOOTER WITH PAGE NUMBER
//     const drawFooter = () => {
//       const range = doc.bufferedPageRange();

//       for (let i = range.start; i < range.start + range.count; i++) {
//         doc.switchToPage(i);

//         doc
//           .fontSize(8)
//           .text(`পৃষ্ঠা ${i + 1}`, 50, doc.page.height - 30, {
//             align: "center",
//           });
//       }
//     };

//     // DRAW
//     drawHeader();
//     drawTableHeader();
//     drawTypeBasedEarningsPages();
//     drawSummary();
//     drawFooter();

//     doc.end();
//   } catch (error) {
//     console.error("PDF Generation Error:", error);
//     res.status(500).send(error.message);
//   }
// };

// module.exports = {
//   getAllEarnPdfGenerator,
// };