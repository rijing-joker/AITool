"use strict";
function createResponseCache({ maxBytes = 8 * 1024 * 1024, maxEntries = 32, ttlMs = 30000 } = {}) {
  const entries = new Map(); let bytes = 0;
  const remove = key => { bytes -= entries.get(key)?.bytes || 0; entries.delete(key); };
  return {
    get(key) {
      const row = entries.get(key);
      if (!row) return null;
      if (Date.now() >= row.until) { remove(key); return null; }
      entries.delete(key); entries.set(key, row); return row.value;
    },
    set(key, value) {
      remove(key);
      const size = Buffer.byteLength(JSON.stringify(value));
      if (size > maxBytes) return;
      while (entries.size >= maxEntries || bytes + size > maxBytes) remove(entries.keys().next().value);
      entries.set(key, { value, bytes: size, until: Date.now() + ttlMs }); bytes += size;
    },
    get bytes() { return bytes; },
  };
}
module.exports = { createResponseCache };
