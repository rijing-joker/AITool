"use strict";
// Proven lookup aliases only. IDs passed to inference/history are unchanged.
function pricingIdentity(model) {
  return String(model || "").trim().toLowerCase().split("/").pop().replace(/[()]/g, " ").replace(/\s+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
}
function knownPricingAliases(model) {
  const id = pricingIdentity(model);
  if (/^gemini-4[.-]hydrogen(?:-orchestrator)?(?:-(?:extra-high|xhigh|high|medium|low))?$/.test(id)) return ["gemini-4-hydrogen"];
  if (/^muse-wonder(?:-1[.-]0)?(?:-(?:extra-high|xhigh|high|medium|low|minimal|max))?$/.test(id)) return ["muse-wonder-1.0"];
  return [];
}
function blocksFamilyFallback(model) {
  const id = pricingIdentity(model);
  if (/^(?:orchestrator(?:-carbon|-argon)?|gemini-pro-orchestrator(?:-argon)?|g1-pro)$/.test(id)) return true;
  if (/^(?:gemini-4[.-]hydrogen|muse-wonder)(?:$|[-.])/.test(id)) return knownPricingAliases(model).length === 0;
  return /^qwen4-max-/.test(id);
}
function supportsOneHourCache(model) {
  return /claude|anthropic/i.test(String(model || "")) || pricingIdentity(model) === "qwen4-max";
}
module.exports = { pricingIdentity, knownPricingAliases, blocksFamilyFallback, supportsOneHourCache };
