const express = require("express");
const appPostCommentController = require("./controller");
const VerifyToken = require("../../../Middleware/verifyToken");
const { writeLimiter } = require("../../../Middleware/security");

const appCommentRoute = express.Router();

// The commenter's identity always comes from the access token.
const stampAuthor = (req, res, next) => {
  req.body = { ...(req.body || {}), email: req.user.email };
  next();
};

appCommentRoute.post("/create-comment", VerifyToken, writeLimiter, stampAuthor, appPostCommentController.appCommentPost);
appCommentRoute.post("/create-reaction", VerifyToken, writeLimiter, stampAuthor, appPostCommentController.appReactionPost);

module.exports = appCommentRoute;
