"use strict";
// TokenTracker 3c3cb32, adapted to the fork's local analytics API.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { computeLocalAchievements } = require("../src/lib/local-api");

test("computeLocalAchievements memoizes repeated hour_start timezone lookups without changing DST or fallback results", () => {
  const originalFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  let formatCalls = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function patchedFormatToParts(...args) {
    formatCalls += 1;
    return originalFormatToParts.apply(this, args);
  };

  try {
    // 200 rows sharing only 6 distinct hourly timestamps across multiple sources/models.
    const hours = [
      "2026-11-01T08:00:00Z", // 01:00 PDT before DST fall-back (night)
      "2026-11-01T09:00:00Z", // 01:00 PST repeated DST hour (night)
      "2026-11-01T10:00:00Z", // 02:00 PST (night)
      "2026-11-01T11:00:00Z", // 03:00 PST (night)
      "2026-11-01T12:00:00Z", // 04:00 PST (night -> crosses bronze=5)
      "2026-11-01T15:00:00Z", // 07:00 PST (daytime, ignored)
    ];
    const rows = [];
    for (let i = 0; i < 200; i += 1) {
      rows.push({
        source: i % 2 === 0 ? "claude" : "codex",
        model: `model-${i % 5}`,
        hour_start: hours[i % hours.length],
        total_tokens: 100,
      });
    }

    const first = computeLocalAchievements(rows, [], {
      timeZoneContext: { timeZone: "America/Los_Angeles", offsetMinutes: -480 },
    });
    const nightOwl = first.find((b) => b.id === "night_owl");
    assert.equal(nightOwl.metric_value, 5);
    assert.equal(nightOwl.tier, 1);
    assert.equal(nightOwl.achieved.bronze, "2026-11-01T12:00:00Z");
    assert.ok(formatCalls <= hours.length, `expected <= ${hours.length} Intl formatToParts calls, got ${formatCalls}`);

    // Subsequent call with the same zone + timestamps hits cache with 0 new ICU calls.
    const callsAfterFirst = formatCalls;
    const second = computeLocalAchievements(rows, [], {
      timeZoneContext: { timeZone: "America/Los_Angeles", offsetMinutes: -480 },
    });
    assert.deepEqual(second, first);
    assert.equal(formatCalls, callsAfterFirst);

    // Invalid IANA timezone falls back cleanly to offsetMinutes.
    const fallback = computeLocalAchievements(rows, [], {
      timeZoneContext: { timeZone: "Invalid/No_Such_Zone", offsetMinutes: -480 },
    });
    assert.equal(fallback.find((b) => b.id === "night_owl").metric_value, 5);
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = originalFormatToParts;
  }
});

test("timezone memo keeps a multi-month history warm across passes", () => {
  const originalFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  let formatCalls = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function patchedFormatToParts(...args) {
    formatCalls += 1;
    return originalFormatToParts.apply(this, args);
  };

  try {
    // A year of half-hour buckets is ~17.5k keys. Every aggregation scans them in
    // order, so a cache smaller than the history evicts each key before reuse.
    const start = Date.parse("2025-01-01T00:00:00Z");
    const rows = Array.from({ length: 17_520 }, (_, i) => ({
      source: "claude",
      model: "model-a",
      hour_start: new Date(start + i * 30 * 60_000).toISOString(),
      total_tokens: 1,
    }));
    const context = { timeZoneContext: { timeZone: "Asia/Kolkata", offsetMinutes: 330 } };

    computeLocalAchievements(rows, [], context);
    assert.ok(formatCalls > 0);
    const callsAfterFirst = formatCalls;
    computeLocalAchievements(rows, [], context);
    assert.equal(formatCalls, callsAfterFirst);
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = originalFormatToParts;
  }
});
