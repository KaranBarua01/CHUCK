// ======================================================
// CHUCK V3 - FEATURE REGISTRY HELPERS
// ======================================================

export function buildFeatureRegistry(features) {
  const ids = new Set();

  const normalized = features.map(feature => {
    if (!feature?.id) {
      throw new Error("Every Chuck feature must have an id.");
    }

    if (ids.has(feature.id)) {
      throw new Error(`Duplicate Chuck feature id: ${feature.id}`);
    }

    ids.add(feature.id);

    if (typeof feature.match !== "function") {
      throw new Error(`Feature ${feature.id} is missing match().`);
    }

    if (typeof feature.run !== "function") {
      throw new Error(`Feature ${feature.id} is missing run().`);
    }

    return {
      priority: 0,
      label: feature.id,
      ...feature
    };
  });

  return Object.freeze(
    normalized.sort(
      (a, b) => b.priority - a.priority
    )
  );
}
