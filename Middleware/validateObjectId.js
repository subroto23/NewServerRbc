const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");

// router.param("id", validateObjectId) rejects malformed ids with a 400
// instead of letting `new ObjectId()` throw deep inside a controller.
const validateObjectId = (req, res, next, value) => {
  if (!ObjectId.isValid(value) || String(new ObjectId(value)) !== value) {
    return next(createHttpError(400, "অবৈধ আইডি"));
  }
  next();
};

module.exports = validateObjectId;
