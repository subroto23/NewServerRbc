const { imgbbApiKey } = require("../../secret");
const express = require("express");
const createHttpError = require("http-errors");
const requireRole = require("../../../Middleware/requireRole");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const uploadRoute = express.Router();
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Proxies image uploads to imgbb so the API key stays on the server.
 * Body: { image: "<base64 or data URL>" }  →  { url, displayUrl }
 */
uploadRoute.post(
  "/image",
  express.json({ limit: "12mb" }),
  requireRole(ACCESS.contributors),
  writeLimiter,
  async (req, res, next) => {
    try {
      const key = imgbbApiKey;
      if (!key) throw createHttpError(503, "ছবি আপলোড এখন বন্ধ আছে");

      const raw = typeof req.body?.image === "string" ? req.body.image : "";
      const match = raw.match(/^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/);
      const base64 = match ? match[2] : raw;
      if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw createHttpError(400, "ছবিটি সঠিক নয়");
      const buffer = Buffer.from(base64, "base64");
      if (buffer.length > MAX_BYTES) throw createHttpError(413, "ছবির সাইজ ৮ MB এর কম হতে হবে");

      // Check the file signature, not just the declared type.
      const isImage =
        (buffer[0] === 0xff && buffer[1] === 0xd8) || // jpeg
        buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || // png
        buffer.subarray(0, 4).toString() === "GIF8" ||
        (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP");
      if (!isImage) throw createHttpError(400, "শুধু JPG, PNG, WEBP বা GIF ছবি দেওয়া যাবে");

      const form = new FormData();
      form.append("key", key);
      form.append("image", buffer.toString("base64"));
      const response = await fetch("https://api.imgbb.com/1/upload", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.data?.url) throw createHttpError(502, "ছবি আপলোড ব্যর্থ হয়েছে");

      res.status(201).json({ url: data.data.url, displayUrl: data.data.display_url });
    } catch (error) {
      next(error);
    }
  },
);

module.exports = uploadRoute;
