"use strict";
// Node 24 can read native enterprise roots. Keep bundled and NODE_EXTRA_CA_CERTS
// roots as well; verification and hostname checks retain their native behavior.
function installSystemCA(tls = require("node:tls")) {
  if (typeof tls.getCACertificates !== "function" || typeof tls.setDefaultCACertificates !== "function") return false;
  const defaults = tls.getCACertificates("default"), system = tls.getCACertificates("system");
  const roots = [...new Set([...defaults, ...system])];
  if (roots.length > defaults.length) tls.setDefaultCACertificates(roots);
  return true;
}
module.exports = { installSystemCA };
