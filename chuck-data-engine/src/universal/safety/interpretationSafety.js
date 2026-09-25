// ======================================================
// CHUCK 3.9.7.5 - INTERPRETATION CLAIM SAFETY
// ======================================================
// Grouped differences are descriptive patterns unless Chuck actually ran the
// statistical/predictive primitive required by stronger language. The
// deterministic result remains authoritative; prose cannot upgrade evidence.
// ======================================================

export function validateInterpretationClaims(text, plan = {}, result = {}) {
  const value = String(text || "").trim();
  if (!value) return { ok: true, text: "", issues: [] };

  const issues = [];
  const hasCorrelation = hasCorrelationComputation(plan, result);
  if (!hasCorrelation && /\b(?:correlation|correlated|correlates?)\b/i.test(value)) {
    issues.push({ code: "UNCOMPUTED_CORRELATION_CLAIM", message: "Correlation language requires a calculated correlation primitive." });
  }

  const hasSignificance = hasOperation(plan, ["significance", "statistical_significance", "hypothesis_test", "p_value"]);
  if (!hasSignificance && /\b(?:statistically\s+significant|significant(?:ly)?)\b/i.test(value)) {
    issues.push({ code: "UNCOMPUTED_SIGNIFICANCE_CLAIM", message: "Significance language requires a statistical significance test." });
  }

  const hasPrediction = hasOperation(plan, ["predict", "prediction", "regression_model", "forecast"]);
  if (!hasPrediction && /\b(?:predicts?|predictive|forecast(?:s|ed)?)\b/i.test(value)) {
    issues.push({ code: "UNCOMPUTED_PREDICTION_CLAIM", message: "Predictive language requires a predictive/forecast primitive." });
  }

  // Chuck 3.9.7.5 has no causal-identification primitive. A ranking or grouped
  // difference cannot become a driver/cause assertion.
  if (/\b(?:causes?|caused|causing|drives?|driver(?:s)?|drove|driven by|because of|responsible for|led to|leads to)\b/i.test(value)) {
    issues.push({ code: "UNSUPPORTED_CAUSAL_CLAIM", message: "Causal/driver language is not supported by descriptive QFR analysis." });
  }

  return { ok: issues.length === 0, text: issues.length ? "" : value, issues };
}

export function hasCorrelationComputation(plan = {}, result = {}) {
  if (hasOperation(plan, ["correlation"])) return true;
  return Boolean(result?.metadata?.correlationComputed || result?.provenance?.correlationComputed);
}

function hasOperation(plan = {}, allowed = []) {
  const wanted = new Set(allowed.map(value => String(value).toLowerCase()));
  const metrics = [
    ...(Array.isArray(plan?.metrics) ? plan.metrics : []),
    ...(Array.isArray(plan?.queryPlan?.metrics) ? plan.queryPlan.metrics : []),
    ...(Array.isArray(plan?.pipelines) ? plan.pipelines.flatMap(item => item?.metrics || []) : []),
    ...(Array.isArray(plan?.queryPlan?.pipelines) ? plan.queryPlan.pipelines.flatMap(item => item?.metrics || []) : [])
  ];
  return metrics.some(item => wanted.has(String(item?.operation || item?.id || "").toLowerCase()));
}
