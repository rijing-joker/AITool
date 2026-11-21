"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), index = require("../src/lib/agy-summary-index");
const id = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const vint = value => { const bytes = []; do { const b = value & 127; value >>>= 7; bytes.push(value ? b | 128 : b); } while (value); return Buffer.from(bytes); };
const field = (n, value) => { const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value); return Buffer.concat([vint(n * 8 + 2), vint(bytes.length), bytes]); };
const entry = (key, parent = "") => field(1, Buffer.concat([field(1, key), field(2, Buffer.concat([field(1, "Native summary"), field(4, key), field(24, parent), field(99, "unknown retained field")]))]));
test("native key removal preserves another summary that references the deleted parent ID byte-for-byte", () => {
  const first = entry(id), second = entry(other, id), before = Buffer.concat([first, second]);
  const result = index.remove(before, id); assert.equal(result.removed, 1); assert.deepEqual(result.bytes, second);
  assert.equal(index.entries(result.bytes)[0].id, other); assert.deepEqual(index.remove(before, other).bytes, first);
});
test("truncation, malformed mapping, duplicate keys, invalid native summaries and unknown root schema refuse deletion", () => {
  for (const bytes of [entry(id).subarray(0, -1), field(2, "unknown schema"), field(1, field(1, id)), Buffer.concat([entry(id), entry(id)]), field(1, Buffer.concat([field(1, id), field(2, field(4, 'invalid trajectory'))])), Buffer.from([0x0a,0xff])])
    assert.throws(() => index.remove(bytes, id), { code: "AGY_DELETE_UNKNOWN_INDEX" });
  assert.deepEqual(index.remove(Buffer.alloc(0), id), { bytes: Buffer.alloc(0), removed: 0 });
});
test("native trajectory and root/parent references differ from the map key and never select another row for deletion",()=>{
  const root='33333333-3333-4333-8333-333333333333',summary=Buffer.concat([field(4,other),field(17,Buffer.concat([field(5,root),field(6,root)])),field(24,other)]), row=field(1,Buffer.concat([field(1,id),field(2,summary)]));
  assert.doesNotThrow(()=>index.validateSummary(summary));assert.equal(index.entries(row)[0].id,id);assert.equal(index.remove(row,id).removed,1);assert.equal(index.remove(row,other).removed,0);assert.equal(index.remove(row,root).removed,0);
});
