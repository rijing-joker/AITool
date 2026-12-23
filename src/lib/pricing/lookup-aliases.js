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
// Match the published SKUs before source normalizers and family fallbacks
// erase delivery, speed or version suffixes. null delegates to older rules,
// "" means a related SKU with no published price.
function reviewedPricingKey(model) {
  const raw = model.trim().toLowerCase();
  const id = raw.replace(/[^a-z0-9.]+/g, "-").replace(/-+$/, "");
  let key;
  if (/(?:^|\/)(?:step-5(?:-preview)?|mimo-v2\.6-(?:pro(?:-ultraspeed)?|flash))$/.test(raw)) {
    key = raw.slice(raw.lastIndexOf("/") + 1);
  } else if (/(?:step-5|mimo-v2[.-]6)/.test(raw)) {
    key = "";
  } else if (/(?:^|[^a-z0-9])(?:gemini-helium|gemini-?4-?helium)/.test(raw)) {
    const helium = /(?:^|[^a-z0-9])(?:gemini-helium|gemini-?4-?helium)(.*)$/.exec(raw);
    key = /^(?:-(?:control|tiered)(?:-(?:minimal|low|medium|high|xhigh))?|-(?:minimal|low|medium|high|xhigh)(?:-(?:control|tiered))?)?$/.test(helium[1])
      ? "gemini-helium" : "";
  } else {
    const claude = /(?:^|[^a-z0-9])(?:(opus|sonnet)-5[.-]([56])|5[.-]([56])-(opus|sonnet)|(fable)-5[.-]1)(.*)$/.exec(id);
    const kimi = /(?:^|[^a-z0-9])(?:kimi-)?k3[.-]2-flash(.*)$/.exec(id);
    const cyber = /(?:^|[^a-z0-9])(gpt-6[.-]2-cyber|gpt-6-cyber|gpt-5[.-]6-cyber)(.*)$/.exec(id);
    const gpt = /(?:^|[^a-z0-9])(gpt-6[.-][23]-(?:astra|sol)(?:-healthcare|-law)?|gpt-6[.-]1-terra-healthcare|gpt-6-luna-healthcare)(.*)$/.exec(id);
    if (claude) {
      const family = claude[1] || claude[4] || claude[5];
      const minor = claude[2] || claude[3] || "1";
      const suffix = claude[6];
      if (minor === "5" && !suffix.includes("fast")) return null;
      const fast = /(?:^|-)fast(?:-|$)/.test(suffix);
      key = /^(?:-(?:thinking|minimal|low|medium|high|xhigh|max|fast|default|\d{8}|v\d+-\d+))*$/.test(suffix) && (!fast || family === "opus")
        ? "claude-" + family + "-5-" + minor + (fast ? "-fast" : "") : "";
    } else if (kimi || cyber) {
      const suffix = kimi ? kimi[1] : cyber[2];
      key = /^(?:-(?:thinking|minimal|low|medium|high|xhigh|max))*$/.test(suffix)
        ? (kimi ? "kimi-k3.2-flash" : cyber[1].replace(/^gpt-(\d)-(\d)/, "gpt-$1.$2")) : "";
    } else if (gpt) {
      key = /^(?:-?(?:low|medium|high|xhigh|max)(?:-fast)?|-fast)?$/.test(gpt[2])
        ? gpt[1].replace(/^gpt-6-(\d)/, "gpt-6.$1") : "";
    } else {
      return null;
    }
  }
  if (/(?:^|[^a-z0-9])cline-(?:free|pass)[-/]|[-:]free$/.test(raw)) return "free";
  if (/^(?:local|unpriced)\/|(?:^|[-/:_\s.(])(?:batch|flex)(?:$|[-/:_\s.)])/.test(raw)) return "";
  return key;
}
function supportsOneHourCache(model) {
  return /claude|anthropic/i.test(String(model || "")) || pricingIdentity(model) === "qwen4-max";
}
module.exports = { reviewedPricingKey, pricingIdentity, knownPricingAliases, blocksFamilyFallback, supportsOneHourCache };
