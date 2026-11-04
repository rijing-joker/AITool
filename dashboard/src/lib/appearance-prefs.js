import { useSyncExternalStore } from "react";
const KEY = "aitool.appearance.accent", EVENT = "aitool:appearance";
const accents = new Set(["green", "blue", "copper"]);
let snapshot = { accent: "green", wallpaper: null }, started = false, wallpaperGeneration = 0;
const listeners = new Set();
function publish(value) { snapshot = { ...snapshot, ...value }; if (typeof document !== "undefined") document.documentElement.dataset.aitoolAccent = snapshot.accent; listeners.forEach(listener => listener()); }
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function database() { return new Promise((resolve, reject) => { const opening = indexedDB.open("aitool-appearance", 1); opening.onupgradeneeded = () => opening.result.createObjectStore("assets"); opening.onerror = () => reject(opening.error); opening.onsuccess = () => resolve(opening.result); }); }
async function asset(action, blob) {
  const db = await database();
  try { return await new Promise((resolve, reject) => { const transaction = db.transaction("assets", action === "get" ? "readonly" : "readwrite"), store = transaction.objectStore("assets"), request = action === "get" ? store.get("wallpaper") : action === "delete" ? store.delete("wallpaper") : store.put(blob, "wallpaper"); let result; request.onsuccess = () => { result = request.result; }; transaction.oncomplete = () => resolve(result); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error || new Error("Appearance save aborted")); }); } finally { db.close(); }
}
function installWallpaper(blob) { const previous = snapshot.wallpaper; publish({ wallpaper: blob instanceof Blob && blob.type === "image/jpeg" ? URL.createObjectURL(blob) : null }); if (previous) URL.revokeObjectURL(previous); }
function reloadWallpaper() { const generation = ++wallpaperGeneration; void asset("get").then(blob => { if (generation === wallpaperGeneration) installWallpaper(blob); }).catch(() => {}); }
function initialize() {
  if (started || typeof window === "undefined") return;
  started = true;
  try { const accent = localStorage.getItem(KEY); publish({ accent: accents.has(accent) ? accent : "green" }); } catch {}
  reloadWallpaper();
  window.addEventListener("storage", event => { if (event.key === KEY) publish({ accent: accents.has(event.newValue) ? event.newValue : "green" }); if (event.key === EVENT) reloadWallpaper(); });
}
export function useAppearancePrefs() { initialize(); return useSyncExternalStore(subscribe, () => snapshot, () => snapshot); }
export function setAccent(accent) { if (!accents.has(accent)) throw new Error("Unknown appearance accent"); localStorage.setItem(KEY, accent); publish({ accent }); }
export async function setWallpaper(file) {
  if (!file || !["image/png", "image/jpeg", "image/webp", "image/avif"].includes(file.type) || file.size > 8 * 1024 * 1024) throw new Error("Choose a PNG, JPEG, WebP or AVIF image below 8 MiB");
  const generation = ++wallpaperGeneration;
  const image = await createImageBitmap(file);
  try {
    if (!image.width || !image.height || image.width > 16384 || image.height > 16384) throw new Error("Image dimensions are too large");
    const scale = Math.min(1, 2560 / image.width, 2560 / image.height), canvas = document.createElement("canvas"); canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85)); if (!blob) throw new Error("Could not prepare the image");
    await asset("put", blob); if (generation === wallpaperGeneration) installWallpaper(blob); try { localStorage.setItem(EVENT, String(Date.now())); } catch {}
  } finally { image.close(); }
}
export async function removeWallpaper() { const generation = ++wallpaperGeneration; await asset("delete"); if (generation === wallpaperGeneration) installWallpaper(null); try { localStorage.setItem(EVENT, String(Date.now())); } catch {} }
