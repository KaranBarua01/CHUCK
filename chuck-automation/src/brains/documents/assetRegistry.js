// ======================================================
// CHUCK 3.9.1 - READ-ONLY ASSET READINESS REGISTRY
// ======================================================

export function isLineCardInventoryRequest(text) {
  const value = String(text || "");
  return /\b(?:which|what|show|list)\b.*\b(?:clients?|accounts?)\b.*\b(?:missing|without|have|has)\b.*\bline\s*cards?\b|\bline\s*card\s+(?:inventory|readiness|coverage)\b/i.test(value);
}

export function lineCardInventory(env = {}) {
  const raw = String(env.CHUCK_ASSET_REGISTRY_JSON || "").trim();
  if (!raw) return { available: false, reason: "Asset Registry is not loaded." };
  try {
    const parsed = JSON.parse(raw);
    const assets = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.assets) ? parsed.assets : [];
    const lineCards = assets.filter(item => String(item?.asset_type || item?.type || "").toLowerCase().replace(/[_-]/g, " ") === "line card");
    return { available: true, assets: lineCards };
  } catch {
    return { available: false, reason: "Asset Registry configuration is invalid." };
  }
}
