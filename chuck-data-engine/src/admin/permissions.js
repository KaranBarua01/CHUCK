// ======================================================
// CHUCK V3 - ADMIN PERMISSIONS
// ======================================================
// Optional allow-list on top of the existing password + channel rules.
// If CHUCK_ADMIN_USER_IDS is blank, the legacy password/channel policy
// remains the authority.
// ======================================================

export function isAdminUserAllowed(env, userId) {
  const configured = String(
    env?.CHUCK_ADMIN_USER_IDS || ""
  )
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  if (configured.length === 0) {
    return true;
  }

  return configured.includes(userId);
}
