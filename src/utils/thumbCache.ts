import { approvedItemImage } from "./itemArt";
import { fetchItemThumbnail } from "./tauriBridge";

const prefix = "item-thumb-v1:";
const pending = new Map<string, Promise<string>>();
const maxEntries = 160;
const ttl = 30 * 86400000;

export function readThumbnail(key: string) {
  try {
    const entry = JSON.parse(localStorage.getItem(prefix+key) ?? "null");
    const url = approvedItemImage(entry?.url);
    if (url) return {url, data: typeof entry.data==="string" && entry.data.startsWith("data:image/webp;base64,")
      ? entry.data as string : undefined, fresh: Date.now()-entry.at < ttl};
  } catch { /* Storage may be disabled. */ }
  return null;
}

export function saveThumbnail(key: string, url: string, data?: string) {
  if (!approvedItemImage(url) || data && data.length > 18000) return;
  try {
    const previous = readThumbnail(key);
    if (previous && !data && (previous.data || previous.url===url)) return;
    const keys = Object.keys(localStorage).filter(k=>k.startsWith(prefix));
    if (!previous && keys.length >= maxEntries) {
      localStorage.removeItem(keys[0]);
    }
    localStorage.setItem(prefix+key,JSON.stringify({url,data,at:Date.now()}));
    window.dispatchEvent(new Event(prefix+key));
  } catch { /* Keep showing the live image when the cache is full. */ }
}

export function onThumbnail(key: string, notify: () => void) {
  window.addEventListener(prefix+key,notify);
  return () => window.removeEventListener(prefix+key,notify);
}

async function shrink(url: string) {
  const bytes = await fetchItemThumbnail(url);
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]),{resizeWidth:112,resizeQuality:"high"});
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = Math.min(bitmap.height,160);
    canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas.toDataURL("image/webp",0.84);
  } finally { bitmap.close(); }
}

export function loadThumbnail(url: string) {
  const running = pending.get(url);
  if (running) return running;
  const task = shrink(url).finally(()=>pending.delete(url));
  pending.set(url,task);
  return task;
}
