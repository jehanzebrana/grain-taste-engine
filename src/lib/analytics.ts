import { sendLog } from "./api";

type LogEvent = { name: string; t: number; props?: object };

const FLUSH_AFTER_MS = 4000;
const FLUSH_AT = 20;

let buffer: LogEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const batch = buffer;
  buffer = [];
  sendLog(batch);
}

/** Records a product event; batches are sent on a timer and when the tab is hidden. */
export function track(name: string, props?: object) {
  if (typeof window === "undefined") return;
  if (!listening) {
    listening = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }
  buffer.push({ name, t: Date.now(), props });
  if (buffer.length >= FLUSH_AT) flush();
  else timer ??= setTimeout(flush, FLUSH_AFTER_MS);
}
