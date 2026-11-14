import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../ui/foundation/ThemeProvider";
import { getCachedNativeSystemDark } from "./native-bridge";

afterEach(() => { cleanup(); localStorage.clear(); document.documentElement.classList.remove("dark"); delete window.webkit; vi.unstubAllGlobals(); });

it("native appearance pushes preserve pinned themes while refreshing the system cache", () => {
  window.webkit = { messageHandlers: { nativeBridge: { postMessage: vi.fn() } } };
  for (const theme of ["light", "dark", "system"]) {
    localStorage.setItem("tokentracker-theme", theme);
    const view = render(<ThemeProvider><span /></ThemeProvider>);
    for (const isDark of [true, false, true]) {
      act(() => window.dispatchEvent(new CustomEvent("native:systemAppearanceChanged", { detail: { isDark } })));
      expect(getCachedNativeSystemDark()).toBe(isDark);
      expect(document.documentElement.classList.contains("dark")).toBe(theme === "system" ? isDark : theme === "dark");
    }
    view.unmount();
  }
});
