// ======================================================
// CHUCK 3.3.0-alpha.2.5 - USER-AWARE PERSONALITY PROFILES
// ======================================================
// Personality profiles affect social presentation only. They never affect
// business calculations, actor scope, permissions, QBO truth or ratings.
// ======================================================

const USER_PROFILES = Object.freeze({
  // Legacy compatibility entry. This older value looks like a DM/conversation
  // ID, so new behavior must never rely on it as actor identity.
  D0B0CQ4MM70: {
    style: "flirty-texas",
    flirtyAllowed: true,
    compatibilityOnly: true
  },

  // Explicit Slack-user flirty profile requested for Chuck.
  U0BH6H9DLSY: {
    style: "flirty-texas",
    flirtyAllowed: true,
    compatibilityOnly: false
  }
});

const DEFAULT_PROFILE = Object.freeze({
  style: "standard-texas",
  flirtyAllowed: false,
  compatibilityOnly: false
});

export function getUserProfile(userId) {
  const id = String(userId || "").trim();
  return USER_PROFILES[id] || DEFAULT_PROFILE;
}

export function isFlirtyProfile(userId) {
  return Boolean(getUserProfile(userId).flirtyAllowed);
}

export function listFlirtyProfileIds() {
  return Object.entries(USER_PROFILES)
    .filter(([, profile]) => profile.flirtyAllowed)
    .map(([id]) => id);
}
