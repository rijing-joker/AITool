"use strict";
// cc-switch abf50589ed0f/76e19b47cfb8 (MIT): agy, not Gemini CLI, quota.
const text = value => typeof value === "string" ? value.trim().slice(0, 512) : "";
function planOf(body) {
  const tier = body?.paidTier?.name ? body.paidTier : body?.currentTier;
  let plan = text(tier?.name) || ({ "free-tier": "Free", "standard-tier": "Paid" }[tier?.id] ?? "");
  const variant = { "g1-ultra-lite-tier": "5x", "g1-ultra-tier": "20x" }[tier?.id];
  if (variant && /ultra/i.test(plan) && !/(?:5x|20x)/i.test(plan)) plan += ` ${variant}`;
  return plan || null;
}
function projectOf(body) {
  const project = body?.cloudaicompanionProject;
  return text(typeof project === "string" ? project : project?.id || project?.projectId) || null;
}
function ineligibleReason(body) {
  const denied = Array.isArray(body?.ineligibleTiers) ? body.ineligibleTiers : [];
  const allowed = Array.isArray(body?.allowedTiers) ? body.allowedTiers : [];
  const hasFree = body?.currentTier?.id === "free-tier" || allowed.some(tier => tier.id === "free-tier");
  if (body?.gcpManaged !== true && !hasFree) {
    const reason = denied.find(tier => tier.tierId === "free-tier" && text(tier.reasonMessage));
    if (reason) return text(reason.reasonMessage);
  }
  return !body?.currentTier ? text(denied.find(tier => text(tier.reasonMessage))?.reasonMessage) || null : null;
}
async function readQuota(post) {
  let setup;
  try { setup = await post("loadCodeAssist", { metadata: { ideType: "ANTIGRAVITY" } }); }
  catch (error) { if (error.status === 401) throw error; setup = null; }
  if (setup?.response.status === 401) throw Object.assign(new Error("Antigravity quota login rejected"), { status: 401 });
  const plan = setup?.response.ok ? planOf(setup.body) : null;
  const project = setup?.response.ok ? projectOf(setup.body) : null;
  const reason = setup?.response.ok ? ineligibleReason(setup.body) : null;
  if (reason) throw Object.assign(new Error(reason), { code: "AGY_INELIGIBLE" });
  const result = await post("retrieveUserQuotaSummary", project ? { project } : {});
  if (!result.response.ok) throw Object.assign(new Error(`Antigravity quota failed (HTTP ${result.response.status})`), { status: result.response.status });
  if (!Array.isArray(result.body.groups)) throw new Error("Unrecognized Antigravity quota");
  return { plan, groups: result.body.groups.map(group => ({ displayName: text(group.displayName),
    buckets: (Array.isArray(group.buckets) ? group.buckets : []).map(bucket => ({ bucketId: text(bucket.bucketId),
      remainingFraction: Number.isFinite(bucket.remainingFraction) ? Math.max(0, Math.min(1, bucket.remainingFraction)) : null,
      resetTime: text(bucket.resetTime) || null })) })) };
}
module.exports = { planOf, projectOf, ineligibleReason, readQuota };
