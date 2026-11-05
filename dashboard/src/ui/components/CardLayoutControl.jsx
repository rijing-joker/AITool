import React, { useState } from "react";
import { copy } from "../../lib/copy";
export function useCardLayout(scope) {
  const key = `aitool.card-layout.${scope}`;
  const [layout, setLayout] = useState(() => { try { const value = localStorage.getItem(key); return ["rows", "masonry", "compact"].includes(value) ? value : "rows"; } catch { return "rows"; } });
  return [layout, value => { setLayout(value); try { localStorage.setItem(key, value); } catch {} }];
}
export function CardLayoutControl({ layout, onChange }) {
  return <label className="inline-flex min-h-10 items-center gap-2 text-sm">{copy("shared.card_layout.label")}<select value={layout} onChange={event => onChange(event.target.value)} className="h-10 rounded-lg border border-oai-gray-300 bg-transparent px-2 dark:border-oai-gray-700">{["rows", "masonry", "compact"].map(value => <option key={value} value={value}>{copy(`shared.card_layout.${value}`)}</option>)}</select></label>;
}
export const cardLayoutClass = layout => layout === "masonry" ? "columns-1 gap-3 lg:columns-2 [&>*]:mb-3 [&>*]:break-inside-avoid" : layout === "compact" ? "flex flex-col gap-2" : "grid grid-cols-1 gap-3 lg:grid-cols-2";
