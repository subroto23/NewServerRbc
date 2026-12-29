const { NewsModel } = require("../../Dbconfig/DatabaseConfig");

/**
 * সংবাদের হালকা তালিকা (পুরো লেখা নয়): হোমপেজ, সকল সংবাদের পাতা, খোঁজা, সাইটম্যাপ।
 *
 *   GET /api/news/list?page=1&limit=12          → পাতা অনুযায়ী
 *   GET /api/news/list?skip=19&limit=6          → "আরও দেখুন" (এতগুলো বাদ দিয়ে)
 *   GET /api/news/list?q=পূজা                     → শিরোনাম বা লেখায় খোঁজা
 *   GET /api/news/list?fields=index&limit=1000  → লেখা ছাড়া শুধু শিরোনাম, তারিখ, ছবি (সাইটম্যাপ)
 *
 * প্রতিটি সংবাদে details এর বদলে ছোট excerpt (সাধারণ লেখা) যায়, তাই উত্তর ছোট থাকে।
 */
const strip = (html = "", max = 300) => {
  const text = String(html || "")
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text;
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const int = (v, def, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

const newsListController = async (req, res, next) => {
  try {
    const index = req.query.fields === "index";
    const limit = int(req.query.limit, 12, 1, index ? 5000 : 48);
    const page = int(req.query.page, 1, 1, 100000);
    const skip = req.query.skip !== undefined ? int(req.query.skip, 0, 0, 1000000) : (page - 1) * limit;
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";

    const filter = {};
    if (q) {
      // প্রতিটি শব্দ শিরোনাম বা লেখায় থাকতে হবে
      filter.$and = q.split(/\s+/).filter(Boolean).slice(0, 6).map((w) => {
        const re = new RegExp(escapeRe(w), "i");
        return { $or: [{ title: re }, { details: re }] };
      });
    }
    const projection = index
      ? { title: 1, date: 1, createdAt: 1, updatedAt: 1, image: 1, metaImage: 1 }
      : { title: 1, image: 1, metaImage: 1, date: 1, createdAt: 1, createdBy: 1, details: 1 };

    // পুরনো সংবাদে তারিখ লেখা (string) থাকতে পারে: তারিখে রূপান্তর করে, না পারলে তৈরির সময় (_id) দিয়ে সাজানো
    const when = { $convert: { input: { $ifNull: ["$date", "$createdAt"] }, to: "date", onError: { $toDate: "$_id" }, onNull: { $toDate: "$_id" } } };
    const [rows, total] = await Promise.all([
      NewsModel.aggregate([{ $match: filter }, { $addFields: { _when: when } }, { $sort: { _when: -1, _id: -1 } }, { $skip: skip }, { $limit: limit }, { $project: { ...projection } }]).toArray(),
      NewsModel.countDocuments(filter),
    ]);
    const items = index
      ? rows
      : rows.map(({ details, ...n }) => ({ ...n, excerpt: strip(details) }));

    res.set("Cache-Control", "public, max-age=60, s-maxage=60, stale-while-revalidate=300");
    res.status(200).send({
      success: true,
      payload: { items, total, page: Math.floor(skip / limit) + 1, limit, skip, pages: Math.max(1, Math.ceil(total / limit)), hasMore: skip + items.length < total, q },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = newsListController;
