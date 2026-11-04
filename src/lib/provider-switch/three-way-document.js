"use strict";
const { isDeepStrictEqual: equal } = require("node:util");
const map = value => value && typeof value === "object" && !Array.isArray(value);
// TOML tables have null prototypes, whereas JSON editor payloads do not.
// Compare document contents after normalizing both representations.
const equalDocument = (left, right) => equal(structuredClone(left), structuredClone(right));
function mergeDocument(base, edited, live, policy = "refuse") {
  const conflicts = [];
  function merge(before, mine, theirs, path) {
    if (equal(before, mine)) return structuredClone(theirs);
    if (equal(before, theirs) || equal(mine, theirs)) return structuredClone(mine);
    if (map(before) && map(mine) && map(theirs)) {
      const result = {};
      for (const key of new Set([...Object.keys(before), ...Object.keys(mine), ...Object.keys(theirs)])) {
        const value = merge(before[key], mine[key], theirs[key], [...path, key]);
        if (value !== undefined) result[key] = value;
      }
      return result;
    }
    conflicts.push(path.join("."));
    return structuredClone(policy === "keepMine" ? mine : theirs);
  }
  const document = merge(structuredClone(base), structuredClone(edited), structuredClone(live), []);
  return { document, conflicts };
}
module.exports = { mergeDocument, equalDocument };
