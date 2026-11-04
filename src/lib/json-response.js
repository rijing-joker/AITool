"use strict";
const zlib = require("node:zlib"), { promisify } = require("node:util");
const gzip = promisify(zlib.gzip), brotli = promisify(zlib.brotliCompress);
const { encodingPreferences } = require("./static-server");
function sendJson(res, value, status = 200, req = {}) {
  const body = Buffer.from(JSON.stringify(value));
  const prefs = encodingPreferences(req?.headers?.["accept-encoding"]);
  const encoding = (body.length >= 1024 || !prefs.identityAllowed) && body.length <= 16 * 1024 * 1024 ? prefs.encodings[0] : null;
  const send = (payload, selected) => {
    if (res.destroyed) return;
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Accept-Encoding",
      ...(selected ? { "Content-Encoding": selected } : {}), "Content-Length": payload.length });
    res.end(req?.method === "HEAD" ? undefined : payload);
  };
  if (encoding) return (encoding === "br" ? brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }) : gzip(body))
    .then(payload => send(payload, encoding), () => {
      if (prefs.identityAllowed) send(body);
      else { res.writeHead(406, { "Vary": "Accept-Encoding" }); res.end(); }
    });
  if (!prefs.identityAllowed) { res.writeHead(406, { "Vary": "Accept-Encoding" }); res.end(); return; }
  send(body);
}
module.exports = { sendJson };
