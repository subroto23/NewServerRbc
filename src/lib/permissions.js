/**
 * Fine-grained permissions a super admin can grant on top of a user's base
 * role. Every area (resource) has up to four actions:
 *   read = দেখা, create = যোগ, update = এডিট, delete = মোছা
 * A permission key is "resource:action", e.g. "earns:update".
 * `api[action]` lists the server routes that action opens: [method, path regex].
 *
 * User management, roles and the activity log are NOT grantable: only the
 * super admin can change who can do what, and see the history.
 */
const ACTIONS = ["read", "create", "update", "delete"];
const ACTION_LABELS = { read: "দেখা", create: "যোগ", update: "এডিট", delete: "মোছা" };

const ID = "[a-f0-9]{24}";
const DOCS_READ = [["GET", /^\/api\/v1\/documents(\/[a-f0-9]{24})?$/]];
const DOCS_CREATE = [["POST", /^\/api\/v1\/documents$/]];
const RESOURCES = [
  // আয়-ব্যয়
  {
    key: "earns", group: "আয়-ব্যয়", label: "আয়",
    api: {
      read: [["GET", new RegExp(`^/api/v1/earns(/${ID})?$`)]],
      create: [["POST", /^\/api\/v1\/earns\/create-earns$/]],
      update: [["PATCH", /^\/api\/v1\/earns\/update(\/[a-f0-9]{24})?$/]],
      delete: [["DELETE", new RegExp(`^/api/v1/earns(/delete)?/${ID}$`)]],
    },
  },
  {
    key: "spends", group: "আয়-ব্যয়", label: "ব্যয়",
    api: {
      read: [["GET", new RegExp(`^/api/v1/spends(/${ID})?$`)]],
      create: [["POST", /^\/api\/v1\/spends\/create-spends$/]],
      update: [["PATCH", /^\/api\/v1\/spends\/update(\/[a-f0-9]{24})?$/]],
      delete: [["DELETE", new RegExp(`^/api/v1/spends(/delete)?/${ID}$`)]],
    },
  },
  {
    key: "puja", group: "আয়-ব্যয়", label: "পূজার হিসাব",
    api: {
      read: [["GET", /^\/puja\/parbon(\/single\/puja\/[a-f0-9]{24})?$/]],
      create: [["POST", /^\/puja\/parbon\/create$/]],
    },
  },
  { key: "pdf", group: "আয়-ব্যয়", label: "হিসাবের PDF রিপোর্ট", api: { read: [["GET", /^\/api\/v1\/pdv-csv-generate\/pdf$/]] } },

  // বকেয়া ও মাসিক চাঁদা
  {
    key: "monthly", group: "বকেয়া ও মাসিক চাঁদা", label: "মাসিক চাঁদা (সবার)",
    api: {
      read: [["GET", /^\/api\/month\/cada\/admin$/], ["GET", /^\/api\/auth\/user$/]],
      // চাঁদা জমার পর যে রশিদ তৈরি হয়, তার কপি রাখা
      create: [["POST", /^\/api\/month\/cada\/create$/], ...DOCS_CREATE],
    },
  },
  {
    key: "dues", group: "বকেয়া ও মাসিক চাঁদা", label: "বকেয়া ও লেনদেন",
    api: {
      read: [["GET", /^\/due\/details(\/.*)?$/]],
      create: [["POST", /^\/due\/details\/create$/]],
      update: [["PUT", new RegExp(`^/due/details/update/${ID}$`)], ["POST", new RegExp(`^/due/details/${ID}/transactions(/${ID}/reverse)?$`)]],
      delete: [["DELETE", new RegExp(`^/due/details/${ID}$`)]],
    },
  },

  // পূজার প্রণামী
  {
    key: "pronami", group: "পূজার প্রণামী", label: "পূজার প্রণামী",
    api: {
      read: [["GET", /^\/cada\/details(\/.*)?$/], ["GET", /^\/cada\/campaigns$/]],
      create: [["POST", /^\/cada\/details\/create$/], ["POST", /^\/cada\/campaigns$/]],
      update: [["PATCH", new RegExp(`^/cada/details/update/${ID}$`)], ["POST", new RegExp(`^/cada/details/${ID}/payments$`)], ["PATCH", new RegExp(`^/cada/campaigns/${ID}$`)]],
      delete: [["DELETE", new RegExp(`^/cada/details/${ID}$`)], ["DELETE", new RegExp(`^/cada/campaigns/${ID}$`)]],
    },
  },

  // সংবাদ ও উৎসব
  {
    key: "titles", group: "সংবাদ ও উৎসব", label: "টাইটেল (স্ক্রলিং নিউজ)",
    api: {
      read: [["GET", new RegExp(`^/title/heading/${ID}$`)]],
      create: [["POST", /^\/title\/heading\/create$/]],
      update: [["PUT", new RegExp(`^/title/heading/update/${ID}$`)]],
      delete: [["DELETE", new RegExp(`^/title/heading/${ID}$`)]],
    },
  },
  // নিজের পোস্ট সবাই এডিট/মুছতে পারে; এটা অন্যের পোস্ট ও উৎসবের জন্য
  { key: "posts", group: "সংবাদ ও উৎসব", label: "অন্যের পোস্ট ও উৎসব", api: { update: [], delete: [] } },

  // সদস্য ও যোগাযোগ (ইউজার ও রোল বাদে)
  {
    key: "villagers", group: "সদস্য ও যোগাযোগ", label: "গ্রামবাসীর তথ্য",
    api: {
      read: [["GET", /^\/api\/v1\/village-people(\/.*)?$/]],
      create: [["POST", /^\/api\/v1\/village-people$/]],
      update: [["PUT", /^\/api\/v1\/village-people\/.+$/]],
      delete: [["DELETE", new RegExp(`^/api/v1/village-people/${ID}$`)]],
    },
  },
  {
    key: "messages", group: "সদস্য ও যোগাযোগ", label: "ই-মেইল ও নোটিফিকেশন",
    api: {
      read: [["GET", /^\/api\/v1\/device\/token$/], ["GET", /^\/api\/auth\/user$/]],
      create: [["POST", /^\/api\/v1\/sms\/(events|month-cada\/due)$/]],
    },
  },

  // টুলস
  // তিন ধরনের ডকুমেন্ট একই রুটে থাকে; কোন ধরনটি কার জন্য খোলা, তা documents/controller.js ঠিক করে।
  // "documents" আগে তিনটিই খুলত, এখন শুধু নোটিশ: রশিদ ও রিপোর্টে টাকার হিসাব থাকে, তাই আলাদা টিক লাগে।
  { key: "documents", group: "অন্যান্য টুলস", label: "নোটিশ ও প্যাড", api: { read: DOCS_READ, create: DOCS_CREATE } },
  { key: "receipts", group: "অন্যান্য টুলস", label: "টাকার রশিদ", api: { read: DOCS_READ, create: DOCS_CREATE } },
  { key: "reports", group: "অন্যান্য টুলস", label: "সংরক্ষিত রিপোর্ট", api: { read: DOCS_READ } },
  { key: "links", group: "অন্যান্য টুলস", label: "পুরনো টুলসের লিংক", api: { read: [] } },

  // সাইট সেটিংস
  {
    key: "banners", group: "সাইট সেটিংস", label: "ব্যানার",
    api: {
      create: [["POST", /^\/api\/v1\/(create-banner|top-banners|bottom-banners)$/]],
      delete: [["DELETE", new RegExp(`^/api/v1/(banners/delete|top-banners|bottom-banners)/${ID}$`)]],
    },
  },
  { key: "meet", group: "সাইট সেটিংস", label: "গুগল মিট লিংক", api: { update: [["POST", /^\/api\/v1\/google-meet$/]] } },

  // প্রেজেন্টেশন: টিভি/প্রজেক্টরে আয়-ব্যয়, তুলনা ও পূজার হিসাব দেখানো। কোন অংশ দেখানো যাবে তা সুপার এডমিন ঠিক করেন।
  { key: "present", group: "প্রেজেন্টেশন", label: "প্রেজেন্টেশন (টিভি ও স্লাইড)", api: { read: [] } },
];

const BY_RESOURCE = Object.fromEntries(RESOURCES.map((r) => [r.key, r]));
const PERMISSION_KEYS = RESOURCES.flatMap((r) => ACTIONS.filter((a) => r.api[a]).map((a) => `${r.key}:${a}`));
const VALID = new Set(PERMISSION_KEYS);

// Keys from the first version (one key per dashboard tab) -> new keys.
const LEGACY = {
  "finance.earns": ["earns:read"],
  "finance.spends": ["spends:read"],
  "finance.add-earn": ["earns:read", "earns:create", "earns:update", "earns:delete"],
  "finance.add-spend": ["spends:read", "spends:create", "spends:update", "spends:delete"],
  "finance.puja": ["puja:read", "puja:create"],
  "finance.pdf": ["pdf:read"],
  "dues.overview": ["monthly:read", "dues:read"],
  "dues.ledger": ["dues:read", "dues:update"],
  "dues.new": ["dues:read", "dues:create"],
  "dues.monthly": ["monthly:read", "monthly:create"],
  "pronami.list": ["pronami:read", "pronami:update", "pronami:delete"],
  "pronami.new": ["pronami:read", "pronami:create"],
  "content.titles": ["titles:read", "titles:update", "titles:delete"],
  "content.new-title": ["titles:create"],
  "content.manage-all": ["posts:update", "posts:delete"],
  "members.villagers": ["villagers:read", "villagers:create", "villagers:update", "villagers:delete"],
  "members.messages": ["messages:read", "messages:create"],
  "tools.notice": ["documents:create"],
  "tools.payslip": ["receipts:create"],
  "tools.history": ["documents:read"],
  "tools.links": ["links:read"],
  "settings.banners": ["banners:create", "banners:delete"],
  "settings.meet": ["meet:update"],
};

/** Built-in custom roles created on first use; the admin can edit them. */
const DEFAULT_ROLES = [
  {
    slug: "manager",
    name: "ম্যানেজার",
    description: "আয়-ব্যয় যোগ/এডিট/মোছা এবং মাসিক চাঁদা ও বকেয়ার হিসাব রাখা",
    permissions: [
      "earns:read", "earns:create", "earns:update", "earns:delete",
      "spends:read", "spends:create", "spends:update", "spends:delete",
      "pdf:read", "monthly:read", "monthly:create",
      "dues:read", "dues:create", "dues:update",
    ],
  },
];

const cleanPermissions = (list) => {
  const out = new Set();
  (Array.isArray(list) ? list : []).forEach((k) => {
    if (typeof k !== "string") return;
    if (VALID.has(k)) out.add(k);
    else (LEGACY[k] || []).forEach((n) => out.add(n));
  });
  return [...out];
};

/** Does one of `perms` open this request? */
const permits = (perms, method, path) =>
  perms.some((key) => {
    const [res, action] = key.split(":");
    return (BY_RESOURCE[res]?.api[action] || []).some(([m, re]) => m === method && re.test(path));
  });

/** For the website: areas with their available actions (no regexes). */
const publicCatalog = () => ({
  actions: ACTIONS.map((a) => ({ key: a, label: ACTION_LABELS[a] })),
  resources: RESOURCES.map((r) => ({ key: r.key, group: r.group, label: r.label, actions: ACTIONS.filter((a) => r.api[a]) })),
});

module.exports = { RESOURCES, ACTIONS, PERMISSION_KEYS, DEFAULT_ROLES, cleanPermissions, permits, publicCatalog };
