const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { parseAmount, cleanText, isoDate } = require("../lib/money");
const { isPaged, paginate, pageBody } = require("../lib/paging");

/**
 * Shared income/expense controller. Only the listed fields are ever written,
 * so a request cannot inject arbitrary keys into the collection.
 *
 * fields = { date: "earnDate", person: "senderName", details: "earnDetails", value: "earnValue" }
 * categories = the values the form may send as `catagory`
 */
const createFinanceController = (collection, fields, { categories = ["rbc", "village"] } = {}) => {
  const CATEGORIES = categories;
  const pick = (body = {}, { partial = false } = {}) => {
    const doc = {};
    const has = (key) => body[key] !== undefined;
    if (!partial || has(fields.date)) doc[fields.date] = isoDate(body[fields.date]);
    if (!partial || has(fields.person)) doc[fields.person] = cleanText(body[fields.person], 120);
    if (!partial || has(fields.details)) doc[fields.details] = cleanText(body[fields.details], 500);
    if (!partial || has(fields.value)) doc[fields.value] = parseAmount(body[fields.value]);
    if (!partial || has("catagory")) {
      if (!CATEGORIES.includes(body.catagory)) throw createHttpError(400, "ক্যাটাগরি নির্বাচন করুন");
      doc.catagory = body.catagory;
    }
    if (!partial || has("type")) doc.type = cleanText(body.type, 40) || "others";
    return doc;
  };

  return {
    create: async (req, res, next) => {
      try {
        const doc = { ...pick(req.body), createdBy: req.user.email, createdAt: new Date() };
        const result = await collection.insertOne(doc);
        req.audit = { after: doc };
        res.status(201).send(result);
      } catch (error) {
        next(error);
      }
    },

    list: async (req, res, next) => {
      try {
        const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
        const filter = CATEGORIES.includes(search) ? { catagory: search } : {};
        if (!isPaged(req)) {
          const result = await collection.find(filter).sort({ _id: -1 }).toArray();
          return res.status(200).send(result);
        }
        // ?page=&limit=&sort=date|value|person|created&order=&q=&from=&to=&type=
        const type = typeof req.query.type === "string" ? req.query.type.trim().slice(0, 40) : "";
        if (type) filter.type = type;
        const page = await paginate(collection, req, {
          filter,
          sortable: { date: fields.date, value: fields.value, person: fields.person, created: "_id" },
          defaultSort: "date",
          search: [fields.person, fields.details, "type"],
          date: { field: fields.date, type: "string" },
        });
        const [byType, byCategory] = await Promise.all([
          collection.aggregate([{ $match: page.filter }, { $group: { _id: "$type", sum: { $sum: `$${fields.value}` } } }]).toArray(),
          collection.aggregate([{ $match: page.filter }, { $group: { _id: "$catagory", sum: { $sum: `$${fields.value}` } } }]).toArray(),
        ]);
        const summary = {
          total: byType.reduce((t, x) => t + (x.sum || 0), 0),
          byType: Object.fromEntries(byType.map((x) => [x._id || "others", x.sum || 0])),
          byCategory: Object.fromEntries(byCategory.map((x) => [x._id || "", x.sum || 0])),
        };
        res.status(200).send(pageBody(page, { summary }));
      } catch (error) {
        next(error);
      }
    },

    getOne: async (req, res, next) => {
      try {
        const result = await collection.findOne({ _id: new ObjectId(req.params.id) });
        if (!result) throw createHttpError(404, "তথ্য পাওয়া যায়নি");
        res.status(200).send(result);
      } catch (error) {
        next(error);
      }
    },

    update: async (req, res, next) => {
      try {
        const id = req.params.id || req.body?.id || req.body?._id;
        if (!id || !ObjectId.isValid(id)) throw createHttpError(400, "অবৈধ আইডি");
        const changes = pick(req.body, { partial: true });
        const before = await collection.findOne({ _id: new ObjectId(id) });
        const result = await collection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { ...changes, updatedBy: req.user.email, updatedAt: new Date() } },
        );
        if (!result.matchedCount) throw createHttpError(404, "তথ্য পাওয়া যায়নি");
        req.audit = { before, after: changes };
        res.status(200).send(result);
      } catch (error) {
        next(error);
      }
    },

    remove: async (req, res, next) => {
      try {
        const before = await collection.findOne({ _id: new ObjectId(req.params.id) });
        const result = await collection.deleteOne({ _id: new ObjectId(req.params.id) });
        req.audit = { before };
        if (!result.deletedCount) throw createHttpError(404, "তথ্য পাওয়া যায়নি");
        res.status(200).send(result);
      } catch (error) {
        next(error);
      }
    },
  };
};

module.exports = { createFinanceController };
