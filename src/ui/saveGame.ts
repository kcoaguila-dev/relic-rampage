import { deserializeSnapshot, serializeSnapshot } from "../sim/snapshot.js";
import type { RunSnapshot } from "../sim/types.js";

const KEY = "relic-rampage.checkpoint.v1";
export function saveCheckpoint(snap: RunSnapshot): void {
  try { localStorage.setItem(KEY, serializeSnapshot(snap)); } catch { /* storage unavailable */ }
}
export function loadCheckpoint(): RunSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY); if (!raw) return null;
    return deserializeSnapshot(raw);
  } catch { return null; } // corrupted/tampered saves fail closed and are ignored
}
export function clearCheckpoint(): void { try { localStorage.removeItem(KEY); } catch { /* noop */ } }
export function exportCheckpoint(snap: RunSnapshot): void {
  const blob = new Blob([serializeSnapshot(snap)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = `relic-rampage-act${snap.actIndex}-snapshot.json`; a.click();
  URL.revokeObjectURL(url);
}
export async function importCheckpointFile(file: File): Promise<RunSnapshot> {
  const text = await file.text();
  return deserializeSnapshot(text);
}
