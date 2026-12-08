const { imgbbApiKey } = require("../../secret");
const express = require("express");
const createHttpError = require("http-errors");
const crypto = require("crypto");
const { GridFSBucket, ObjectId } = require("mongodb");
const { client } = require("../../Dbconfig/DatabaseConfig");
const requireRole = require("../../../Middleware/requireRole");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const uploadRoute = express.Router();
const MAX_BYTES = 8 * 1024 * 1024;

// Images are stored with imgbb when it works; otherwise (no key, key blocked,
// imgbb down) they go to MongoDB GridFS and are served by this API.
const bucket = () => new GridFSBucket(client.db("rbcDatabase"), { bucketName: "images" });

// sha256 -> { url, displayUrl, storage }: the same picture is stored only once.
const uploadIndex = () => client.db("rbcDatabase").collection("uploadIndex");
let indexReady = null;
const ensureIndex = () => (indexReady ??= uploadIndex().createIndex({ sha256: 1 }, { unique: true }).catch(() => {}));

const MIME = { jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
const sniff = (buffer) => {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return "jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.subarray(0, 4).toString() === "GIF8") return "gif";
  if (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
};

/** Public base URL of this API (env override, else from the request / proxy headers). */
const publicBase = (req) => {
  const fromEnv = String(process.env.PUBLIC_API_URL || "").replace(/\/+$/, "");
  if (fromEnv) return fromEnv;
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
};

/** Try imgbb; returns { url, displayUrl } or null (with the reason logged). */
const uploadToImgbb = async (buffer) => {
  if (!imgbbApiKey) return null;
  try {
    const form = new FormData();
    form.append("key", imgbbApiKey);
    form.append("image", buffer.toString("base64"));
    const response = await fetch("https://api.imgbb.com/1/upload", { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.data?.url) return { url: data.data.url, displayUrl: data.data.display_url || data.data.url };
    console.warn("[upload] imgbb rejected the upload:", data?.error?.message || `HTTP ${response.status}`, "— saving to MongoDB instead");
  } catch (error) {
    console.warn("[upload] imgbb unreachable:", error?.message, "— saving to MongoDB instead");
  }
  return null;
};

const saveToGridFs = (buffer, type, user) =>
  new Promise((resolve, reject) => {
    const stream = bucket().openUploadStream(`upload.${type}`, {
      metadata: { contentType: MIME[type], uploadedBy: user?.email || "", uploadedAt: new Date() },
    });
    stream.once("error", reject);
    stream.once("finish", () => resolve(stream.id));
    stream.end(buffer);
  });

/**
 * POST /api/v1/uploads/image   Body: { image: "<base64 or data URL>" }  →  { url, displayUrl, storage }
 */
uploadRoute.post(
  "/image",
  express.json({ limit: "12mb" }),
  requireRole(ACCESS.contributors),
  writeLimiter,
  async (req, res, next) => {
    try {
      const raw = typeof req.body?.image === "string" ? req.body.image : "";
      const match = raw.match(/^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/);
      const base64 = match ? match[2] : raw;
      if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw createHttpError(400, "ছবিটি সঠিক নয়");
      const buffer = Buffer.from(base64, "base64");
      if (buffer.length > MAX_BYTES) throw createHttpError(413, "ছবির সাইজ ৮ MB এর কম হতে হবে");

      // Check the file signature, not just the declared type.
      const type = sniff(buffer);
      if (!type) throw createHttpError(400, "শুধু JPG, PNG, WEBP বা GIF ছবি দেওয়া যাবে");

      // Same picture uploaded before? Return the existing link instead of a copy.
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      await ensureIndex();
      const known = await uploadIndex().findOne({ sha256 });
      if (known?.url) return res.status(200).json({ url: known.url, displayUrl: known.displayUrl || known.url, storage: known.storage, reused: true });

      let result = await uploadToImgbb(buffer);
      if (result) result.storage = "imgbb";
      else {
        const id = await saveToGridFs(buffer, type, req.user);
        const url = `${publicBase(req)}/api/v1/uploads/image/${id}`;
        result = { url, displayUrl: url, storage: "database" };
      }
      await uploadIndex()
        .updateOne({ sha256 }, { $setOnInsert: { sha256, ...result, size: buffer.length, uploadedBy: req.user?.email || "", createdAt: new Date() } }, { upsert: true })
        .catch(() => {});
      return res.status(201).json(result);
    } catch (error) {
      if (!error.status) console.error("[upload] failed:", error?.message);
      next(error.status ? error : createHttpError(500, "ছবি সংরক্ষণ করা যায়নি, আবার চেষ্টা করুন"));
    }
  },
);

/** GET /api/v1/uploads/image/:id — serves an image stored in MongoDB (cached for a year). */
uploadRoute.get("/image/:id", async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) throw createHttpError(404, "ছবিটি পাওয়া যায়নি");
    const _id = new ObjectId(req.params.id);
    const file = await client.db("rbcDatabase").collection("images.files").findOne({ _id });
    if (!file) throw createHttpError(404, "ছবিটি পাওয়া যায়নি");

    const etag = `"${file._id}"`;
    res.set({
      "Content-Type": file.metadata?.contentType || "application/octet-stream",
      "Content-Length": String(file.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: etag,
    });
    if (req.headers["if-none-match"] === etag) return res.status(304).end();
    bucket()
      .openDownloadStream(_id)
      .on("error", (error) => next(error))
      .pipe(res);
  } catch (error) {
    next(error);
  }
});

module.exports = uploadRoute;
