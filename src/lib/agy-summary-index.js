"use strict";
// Native AGY 1.5.14 descriptor: CascadeTrajectorySummaries.summaries is
// field 1 (map<string, CascadeTrajectorySummary>). Field 4 is a trajectory ID;
// trajectory_metadata (17).root_conversation_id (6) is also a reference.
// Only the map key identifies the selected conversation.
// Preserve retained entries byte-for-byte, including their unknown fields.
const fail = () => Object.assign(new Error("AGY_DELETE_UNKNOWN_INDEX"), { code: "AGY_DELETE_UNKNOWN_INDEX", status: 409 });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function varint(bytes, start) {
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    const b = bytes[start + i];
    if (b === undefined || i === 9 && b > 1) throw fail();
    value |= BigInt(b & 127) << BigInt(7 * i);
    if (b < 128) return [value, start + i + 1];
  }
  throw fail();
}
function fields(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 16 * 1024 * 1024) throw fail();
  const rows = []; let offset = 0;
  while (offset < bytes.length) {
    if (rows.length >= 100000) throw fail();
    const start = offset, [tag, next] = varint(bytes, offset), number = Number(tag >> 3n), wire = Number(tag & 7n);
    if (!number || number > 536870911) throw fail(); offset = next;
    let value;
    if (wire === 0) { const result = varint(bytes, offset); value = result[0]; offset = result[1]; }
    else if (wire === 1 || wire === 5) { const size = wire === 1 ? 8 : 4; value = bytes.subarray(offset, offset + size); offset += size; }
    else if (wire === 2) {
      const [length, at] = varint(bytes, offset);
      if (length > BigInt(bytes.length - at)) throw fail();
      offset = at + Number(length); value = bytes.subarray(at, offset);
    } else throw fail();
    if (offset > bytes.length) throw fail();
    rows.push({ number, wire, value, raw: bytes.subarray(start, offset) });
  }
  return rows;
}
function text(bytes) { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw fail(); } }
function validateSummary(bytes) {
  const summary = fields(bytes), trajectories = summary.filter(field => field.number === 4), metadata = summary.filter(field => field.number === 17);
  if (trajectories.length !== 1 || trajectories[0].wire !== 2 || !uuid.test(text(trajectories[0].value)) || metadata.length > 1) throw fail();
  if (!metadata.length) return;
  if (metadata[0].wire !== 2) throw fail();
  const ids = fields(metadata[0].value).filter(field => field.number === 6);
  if (ids.length > 1 || ids.some(field => field.wire !== 2 || !uuid.test(text(field.value)))) throw fail();
}
function entries(bytes) {
  const seen = new Set();
  return fields(bytes).map(row => {
    if (row.number !== 1 || row.wire !== 2) throw fail();
    const pair = fields(row.value), keys = pair.filter(f => f.number === 1 && f.wire === 2), values = pair.filter(f => f.number === 2 && f.wire === 2);
    if (pair.length !== 2 || keys.length !== 1 || values.length !== 1 || values[0].value.length > 1024 * 1024) throw fail();
    const id = text(keys[0].value);
    if (!uuid.test(id) || seen.has(id)) throw fail();
    validateSummary(values[0].value);
    seen.add(id); return { id, raw: row.raw, summary: values[0].value };
  });
}
function remove(bytes, id) {
  if (!uuid.test(id)) throw fail();
  const rows = entries(bytes);
  return { bytes: Buffer.concat(rows.filter(row => row.id !== id).map(row => row.raw)), removed: rows.filter(row => row.id === id).length };
}
module.exports = { fields, validateSummary, entries, remove, uuid };
