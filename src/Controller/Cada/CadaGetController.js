const { handleSuccess } = require("../../Services/SuccessError");
const { Cada } = require("../../Dbconfig/DatabaseConfig");
const { isPaged, paginate, pageBody } = require("../../lib/paging");
const { resolveCampaign, titleOf, NUM } = require("./campaigns");

// open = বাকি আছে, cleared = পরিশোধিত, partial = কিছু দিয়েছেন, unpaid = কিছুই দেননি
const STATUS = {
  open: { $expr: { $gt: [NUM("fixedTk"), NUM("paidTk")] } },
  cleared: { $expr: { $and: [{ $gt: [NUM("fixedTk"), 0] }, { $gte: [NUM("paidTk"), NUM("fixedTk")] }] } },
  partial: { $expr: { $and: [{ $gt: [NUM("paidTk"), 0] }, { $lt: [NUM("paidTk"), NUM("fixedTk")] }] } },
  unpaid: { $expr: { $and: [{ $gt: [NUM("fixedTk"), 0] }, { $lte: [NUM("paidTk"), 0] }] } },
};

const cadaGetController = async (req, res, next) => {
  try {
    const campaign = await resolveCampaign(req);
    const scope = campaign ? { campaignId: campaign._id } : {};
    const campaignInfo = campaign ? { _id: campaign._id, name: campaign.name, year: campaign.year, title: titleOf(campaign), status: campaign.status, published: campaign.published, current: Boolean(campaign.current) } : null;
    if (isPaged(req)) {
      const status = STATUS[req.query.status] || null;
      const filter = status ? { $and: [scope, status] } : scope;
      const page = await paginate(Cada, req, {
        filter,
        sortable: { name: "name", fixed: "fixedTk", paid: "paidTk", created: "_id" },
        defaultSort: "created",
        search: ["name"],
        date: { field: "createdAt", type: "date" },
      });
      const [sum] = await Cada.aggregate([
        { $match: scope },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            fixed: { $sum: NUM("fixedTk") },
            paid: { $sum: NUM("paidTk") },
            cleared: { $sum: { $cond: [STATUS.cleared.$expr, 1, 0] } },
            partial: { $sum: { $cond: [STATUS.partial.$expr, 1, 0] } },
            unpaid: { $sum: { $cond: [STATUS.unpaid.$expr, 1, 0] } },
          },
        },
      ]).toArray();
      // পুরো তালিকার মোট (ফিল্টার নির্বিশেষে), যাতে উপরের হিসাব সবসময় পূর্ণ থাকে
      const summary = {
        count: sum?.count || 0,
        fixed: sum?.fixed || 0,
        paid: sum?.paid || 0,
        remaining: Math.max(0, (sum?.fixed || 0) - (sum?.paid || 0)),
        cleared: sum?.cleared || 0,
        partial: sum?.partial || 0,
        unpaid: sum?.unpaid || 0,
      };
      return handleSuccess(res, { statusCode: 200, message: "সফলভাবে ডাটা পাওয়া গিয়েছে", payload: pageBody(page, { summary, campaign: campaignInfo }) });
    }
    // পুরনো অ্যাপ: বর্তমান (বা বাছাই করা) তালিকার সবাই
    const data = await Cada.find(scope).sort({ name: 1 }).toArray();
    return handleSuccess(res, {
      statusCode: 200,
      message: "সফলভাবে ডাটা পাওয়া গিয়েছে",
      payload: data,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = cadaGetController;
