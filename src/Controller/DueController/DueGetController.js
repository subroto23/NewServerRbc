const { handleSuccess } = require("../../Services/SuccessError");
const { DueModel } = require("../../Dbconfig/DatabaseConfig");
const { summarize } = require("./dueLedger");
const { isPaged, paginate, pageBody } = require("../../lib/paging");

const DueGetController = async (req, res, next) => {
  try {
    if (isPaged(req)) {
      const status = req.query.status;
      const filter = status === "open" ? { $expr: { $gt: [{ $convert: { input: "$fixedTk", to: "double", onError: 0, onNull: 0 } }, { $convert: { input: "$paidTk", to: "double", onError: 0, onNull: 0 } }] } } : status === "cleared" ? { $expr: { $lte: [{ $convert: { input: "$fixedTk", to: "double", onError: 0, onNull: 0 } }, { $convert: { input: "$paidTk", to: "double", onError: 0, onNull: 0 } }] } } : {};
      const page = await paginate(DueModel, req, {
        filter,
        sortable: { name: "name", fixed: "fixedTk", paid: "paidTk", created: "_id", updated: "updatedAt" },
        defaultSort: "created",
        search: ["name", "source"],
        date: { field: "createdAt", type: "date" },
        map: (due) => ({ ...due, ...summarize(due) }),
      });
      const [sum] = await DueModel.aggregate([
        { $match: page.filter },
        { $group: { _id: null, fixed: { $sum: { $convert: { input: "$fixedTk", to: "double", onError: 0, onNull: 0 } } }, paid: { $sum: { $convert: { input: "$paidTk", to: "double", onError: 0, onNull: 0 } } } } },
      ]).toArray();
      const summary = { fixed: sum?.fixed || 0, paid: sum?.paid || 0, remaining: (sum?.fixed || 0) - (sum?.paid || 0) };
      return handleSuccess(res, { message: "সফলভাবে ডাটা পাওয়া গিয়েছে", payload: pageBody(page, { summary }) });
    }
    const data = await DueModel.find().sort({ _id: -1 }).toArray();
    return handleSuccess(res, {
      message: "সফলভাবে ডাটা পাওয়া গিয়েছে",
      payload: data.map((due) => ({ ...due, ...summarize(due) })),
    });
  } catch (error) {
    next(error);
  }
};

module.exports = DueGetController;
