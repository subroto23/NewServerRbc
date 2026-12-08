/**
 * Server-side pagination, sorting, search and date range for list endpoints.
 *
 * A list is paged only when the request has `?page=` (older clients such as
 * the mobile app still get the full array they expect).
 *
 *   ?page=1&limit=20&sort=earnDate&order=desc&q=text&from=2026-01-01&to=2026-12-31
 *
 * opts = {
 *   sortable: { key: "field" },   // allowed sort keys -> db field
 *   defaultSort: "key", defaultOrder: "desc",
 *   search: ["field", ...],      // fields searched by ?q= (case-insensitive)
 *   date: { field, type: "string" | "date" },   // ?from / ?to
 *   filter: {},                  // fixed filter (e.g. category)
 *   projection, maxLimit, map(item)
 * }
 */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const str = (v) => (typeof v === "string" ? v.trim() : "");

const isPaged = (req) => req.query.page !== undefined || req.query.export === "1";

function buildQuery(req, opts = {}) {
  // ?export=1: প্যাডে ডাউনলোডের জন্য পুরো সীমা একবারে (সর্বোচ্চ ৫০০০)
  const exporting = req.query.export === "1";
  const maxLimit = exporting ? 5000 : opts.maxLimit || 100;
  const page = exporting ? 1 : Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = exporting ? 5000 : Math.min(maxLimit, Math.max(1, parseInt(req.query.limit, 10) || opts.defaultLimit || 20));
  const sortKey = opts.sortable?.[str(req.query.sort)] ? str(req.query.sort) : opts.defaultSort;
  const order = str(req.query.order) === "asc" ? 1 : str(req.query.order) === "desc" ? -1 : opts.defaultOrder === "asc" ? 1 : -1;
  const sortField = opts.sortable?.[sortKey] || "_id";
  // _id as a tie-breaker keeps pages stable when many rows share a value
  const sort = sortField === "_id" ? { _id: order } : { [sortField]: order, _id: order };

  const and = [];
  if (opts.filter && Object.keys(opts.filter).length) and.push(opts.filter);
  const q = str(req.query.q).slice(0, 80);
  if (q && opts.search?.length) {
    const rx = new RegExp(escape(q), "i");
    and.push({ $or: opts.search.map((f) => ({ [f]: rx })) });
  }
  const from = str(req.query.from);
  const to = str(req.query.to);
  if (opts.date && (ISO.test(from) || ISO.test(to))) {
    const range = {};
    if (opts.date.type === "date") {
      if (ISO.test(from)) range.$gte = new Date(`${from}T00:00:00+06:00`);
      if (ISO.test(to)) range.$lte = new Date(`${to}T23:59:59.999+06:00`);
    } else {
      // dates stored as "YYYY-MM-DD..." strings compare correctly as text
      if (ISO.test(from)) range.$gte = from;
      if (ISO.test(to)) range.$lte = `${to}￿`;
    }
    and.push({ [opts.date.field]: range });
  }
  const filter = and.length === 0 ? {} : and.length === 1 ? and[0] : { $and: and };
  return { page, limit, skip: (page - 1) * limit, sort, sortKey, order: order === 1 ? "asc" : "desc", filter };
}

/** Runs the query; returns { items, total, page, pages, limit, sort, order }. */
async function paginate(collection, req, opts = {}) {
  const q = buildQuery(req, opts);
  const [items, total] = await Promise.all([
    collection.find(q.filter, opts.projection ? { projection: opts.projection } : {}).sort(q.sort).skip(q.skip).limit(q.limit).toArray(),
    collection.countDocuments(q.filter),
  ]);
  const pages = Math.max(1, Math.ceil(total / q.limit));
  return {
    items: opts.map ? items.map(opts.map) : items,
    total,
    page: q.page,
    pages,
    limit: q.limit,
    sort: q.sortKey,
    order: q.order,
    filter: q.filter,
  };
}

/** Same response shape for everyone: drop the internal filter. */
const pageBody = ({ filter, ...rest }, extra = {}) => ({ ...rest, ...extra });

module.exports = { isPaged, buildQuery, paginate, pageBody };
