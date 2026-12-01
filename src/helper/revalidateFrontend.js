// Tells the Next.js site that public content changed, so its static pages
// are rebuilt at once (POST <FRONTEND_URL>/api/revalidate).
// Needs FRONTEND_URL and REVALIDATE_SECRET in .env; does nothing without them.
// Never throws and never delays the API response.

const FRONTEND_URL = (process.env.FRONTEND_URL || "").replace(/\/+$/, "");
const SECRET = process.env.REVALIDATE_SECRET || "";

const revalidateFrontend = async (body) => {
  if (!FRONTEND_URL || !SECRET || process.env.NODE_ENV === "test") return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${FRONTEND_URL}/api/revalidate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-revalidate-secret": SECRET },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) console.warn(`[revalidate] ${res.status} for`, body);
  } catch (error) {
    console.warn("[revalidate] failed:", error?.message || error);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Route middleware: after a successful (2xx) response, revalidate `type`.
 * The post id comes from req.params.id or from the created document's id.
 */
const revalidateAfter = (type) => (req, res, next) => {
  res.on("finish", () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const id = req.params?.id || res.locals?.createdId;
      revalidateFrontend(id ? { type, id: String(id) } : { type });
    }
  });
  next();
};

module.exports = { revalidateFrontend, revalidateAfter };
