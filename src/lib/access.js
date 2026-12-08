const { ObjectId } = require("mongodb");
const { customRoles } = require("../Dbconfig/DatabaseConfig");
const { DEFAULT_ROLES, cleanPermissions } = require("./permissions");

// Custom roles change rarely; keep them in memory for a short while.
let cache = { at: 0, list: null };
const TTL = 30_000;
let seeded = false;

async function ensureDefaultRoles() {
  if (seeded) return;
  seeded = true;
  try {
    await Promise.all(
      DEFAULT_ROLES.map((r) =>
        customRoles.updateOne(
          { slug: r.slug },
          { $setOnInsert: { ...r, builtIn: true, createdAt: new Date(), createdBy: "system" } },
          { upsert: true },
        ),
      ),
    );
  } catch {
    seeded = false; // try again on the next request
  }
}

async function allRoles() {
  if (cache.list && Date.now() - cache.at < TTL) return cache.list;
  await ensureDefaultRoles();
  const list = await customRoles.find({}).sort({ createdAt: 1 }).toArray();
  cache = { at: Date.now(), list };
  return list;
}

const clearRoleCache = () => {
  cache = { at: 0, list: null };
};

/** Valid custom-role ids from a list sent by the website. */
async function cleanRoleIds(ids) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String).filter((id) => ObjectId.isValid(id)));
  const roles = await allRoles();
  return roles.filter((r) => wanted.has(String(r._id))).map((r) => String(r._id));
}

/** Permissions a user has beyond the base role: their custom roles + direct grants. */
async function effectivePermissions(account) {
  const direct = cleanPermissions(account?.permissions);
  const ids = new Set((account?.extraRoles || []).map(String));
  if (!ids.size) return direct;
  const roles = await allRoles();
  const fromRoles = roles.filter((r) => ids.has(String(r._id))).flatMap((r) => r.permissions || []);
  return cleanPermissions([...direct, ...fromRoles]);
}

/** Names of the user's custom roles, for display. */
async function roleNames(account) {
  const ids = new Set((account?.extraRoles || []).map(String));
  if (!ids.size) return [];
  const roles = await allRoles();
  return roles.filter((r) => ids.has(String(r._id))).map((r) => ({ id: String(r._id), name: r.name }));
}

module.exports = { allRoles, clearRoleCache, cleanRoleIds, effectivePermissions, roleNames, ensureDefaultRoles };
