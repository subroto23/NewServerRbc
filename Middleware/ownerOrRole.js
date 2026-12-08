const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");

/**
 * Lets the author of a document, or anyone with one of `roles`, continue.
 * Must run after VerifyToken.
 */
const ownerOrRole = (collection, roles) => async (req, res, next) => {
  try {
    // অন্যের পোস্ট/উৎসব: সুপার অ্যাডমিনের দেওয়া "posts:update" / "posts:delete" অনুমতি
    const action = req.method === "DELETE" ? "posts:delete" : "posts:update";
    if (roles.includes(req.user.role) || (req.user.permissions || []).includes(action)) return next();
    const doc = await collection.findOne(
      { _id: new ObjectId(req.params.id) },
      { projection: { email: 1 } },
    );
    if (!doc) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    if (doc.email !== req.user.email) {
      throw createHttpError(403, "শুধু নিজের পোস্ট পরিবর্তন করা যাবে");
    }
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = ownerOrRole;
