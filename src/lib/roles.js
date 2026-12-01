const ROLES = Object.freeze({
  ADMIN: "admin",
  MODERATOR: "moderator",
  RBC: "rbc",
  VILLAGERS: "villagers",
  USER: "user",
});

const ALL_ROLES = Object.values(ROLES);

// Who may do what. Mirrors the dashboard guards in the Next.js app.
const ACCESS = Object.freeze({
  admin: [ROLES.ADMIN],
  cadaManagers: [ROLES.ADMIN, ROLES.MODERATOR],
  members: [ROLES.ADMIN, ROLES.MODERATOR, ROLES.RBC],
  contributors: [ROLES.ADMIN, ROLES.MODERATOR, ROLES.RBC, ROLES.VILLAGERS],
});

module.exports = { ROLES, ALL_ROLES, ACCESS };
