const createHttpError = require("http-errors");
const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { normalize, problem, isDup } = require("../../lib/username");

/** GET /api/auth/username/check?u=suman — লেখার সাথে সাথে জানানো: ঠিক আছে কিনা, আগে থেকে কারো আছে কিনা। */
const checkUsername = async (req, res, next) => {
  try {
    const username = normalize(req.query.u);
    const why = problem(username);
    if (why) return res.send({ success: true, payload: { username, valid: false, available: false, message: why } });
    const owner = await authUser.findOne({ username }, { projection: { email: 1 } });
    const mine = owner?.email === req.user.email;
    res.send({
      success: true,
      payload: { username, valid: true, available: !owner || mine, mine, message: mine ? "এটা আপনারই ইউজারনেম" : owner ? "এই ইউজারনেম আগে থেকেই আছে, অন্য একটি বাছুন" : "পাওয়া যাচ্ছে ✓" },
    });
  } catch (e) {
    next(e);
  }
};

/** PATCH /api/auth/username { username } — নিজের ইউজারনেম বদল। */
const setUsername = async (req, res, next) => {
  try {
    const username = normalize(req.body?.username);
    const why = problem(username);
    if (why) throw createHttpError(400, why);
    const owner = await authUser.findOne({ username }, { projection: { email: 1 } });
    if (owner && owner.email !== req.user.email) throw createHttpError(409, "এই ইউজারনেম আগে থেকেই আছে, অন্য একটি বাছুন");
    req.audit = { note: "ইউজারনেম বদল" };
    try {
      await authUser.updateOne({ email: req.user.email }, { $set: { username, usernameAt: new Date() } });
    } catch (e) {
      if (isDup(e)) throw createHttpError(409, "এই ইউজারনেম আগে থেকেই আছে, অন্য একটি বাছুন");
      throw e;
    }
    res.send({ success: true, message: "ইউজারনেম সংরক্ষিত", payload: { username } });
  } catch (e) {
    next(e);
  }
};

module.exports = { checkUsername, setUsername };
