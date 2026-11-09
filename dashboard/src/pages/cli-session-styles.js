// Source presentation follows cc-switch bd487e8 / reader/agentStyles.ts (MIT).
const generic = {
  accent: "generic",
  connector: "│",
  glyph: "•",
  mergeRead: false,
  mergeMcp: false,
  callTitles: true,
};
export const sessionReaderStyle = (app) => ({
  ...generic,
  ...{
    claude: { accent: "claude", glyph: "⏺", connector: "⎿", mergeMcp: true },
    codex: {
      accent: "codex",
      glyph: "•",
      connector: "└",
      mergeRead: true,
      callTitles: false,
    },
    gemini: {
      accent: "gemini",
      glyph: "✓",
      connector: "│",
      mergeRead: true,
      callTitles: false,
    },
    opencode: {
      accent: "opencode",
      glyph: "✓",
      connector: "│",
      showStepCost: true,
    },
    pi: { accent: "pi", glyph: "•", connector: "│" },
    omp: { accent: "pi", glyph: "•", connector: "│" },
  }[app],
});
