/**
 * Persistent run records (localStorage) — the replay hook: clears, best
 * score, fastest clear, per-hero clears and Endless depth survive between
 * sessions, so every run is chasing something. UI-layer only; the sim
 * never sees this. Fails soft to an in-memory copy when storage is
 * unavailable (private mode, tests).
 */
export interface Records {
  clears: number;
  bestScore: number;
  /** Fastest campaign clear in ticks (0 = no clear yet). */
  bestTicks: number;
  heroClears: Record<string, number>;
  /** Deepest Endless act reached after a campaign clear. */
  endlessBestAct: number;
  totalRuns: number;
}

const STORAGE_KEY = "hexhollowpoint.records.v1";
const EMPTY: Records = { clears: 0, bestScore: 0, bestTicks: 0, heroClears: {}, endlessBestAct: 0, totalRuns: 0 };
let mem: Records | null = null;

export function loadRecords(): Records {
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Records>;
      mem = {
        clears: parsed.clears ?? 0, bestScore: parsed.bestScore ?? 0, bestTicks: parsed.bestTicks ?? 0,
        heroClears: parsed.heroClears ?? {}, endlessBestAct: parsed.endlessBestAct ?? 0, totalRuns: parsed.totalRuns ?? 0,
      };
      return mem;
    }
  } catch { /* storage unavailable — fall through to in-memory */ }
  mem = { ...EMPTY, heroClears: {} };
  return mem;
}

function save(r: Records): void {
  mem = r;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(r)); } catch { /* in-memory only */ }
}

export interface RunEndInfo { isBestScore: boolean; isBestTime: boolean; }
let lastRunEnd: RunEndInfo | null = null;
export function getLastRunEnd(): RunEndInfo | null { return lastRunEnd; }

/** Record a finished run (win or loss). Call exactly once per run — the
 *  caller (main loop) guards on the game-over/victory transition. */
export function noteRunEnd(summary: { score: number; ticks: number; won: boolean; heroKey: string; actIndex: number }): RunEndInfo {
  const r = loadRecords();
  const info: RunEndInfo = { isBestScore: summary.score > r.bestScore, isBestTime: false };
  r.totalRuns++;
  if (summary.score > r.bestScore) r.bestScore = summary.score;
  if (summary.won) {
    r.clears++;
    r.heroClears[summary.heroKey] = (r.heroClears[summary.heroKey] ?? 0) + 1;
    if (r.bestTicks === 0 || summary.ticks < r.bestTicks) { r.bestTicks = summary.ticks; info.isBestTime = true; }
  }
  if (summary.actIndex >= 4) r.endlessBestAct = Math.max(r.endlessBestAct, summary.actIndex);
  save(r);
  lastRunEnd = info;
  return info;
}

/** Track Endless depth live (a won run's game-over was already recorded at
 *  the victory screen, so depth updates separately as acts advance). */
export function noteEndlessAct(actIndex: number): void {
  const r = loadRecords();
  if (actIndex > r.endlessBestAct) { r.endlessBestAct = actIndex; save(r); }
}

export function fmtTicks(ticks: number): string {
  const mins = Math.floor(ticks / 3600); const secs = Math.floor((ticks % 3600) / 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
