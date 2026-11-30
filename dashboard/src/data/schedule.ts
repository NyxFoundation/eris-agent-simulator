// What the environment did, placed on the round axis.
//
// A round-by-round view of a competition is thin without this: the standings move at round 14 and
// the reason is that a crash window opened there. The schedule is drawn from the seed before the
// first block, so it is one line near the top of each scenario's events.jsonl — read as a 128KB head
// rather than as the whole 3MB file, which is what makes it affordable across 35 scenarios.
//
// Windows are converted from the run-relative blocks the schedule records into rounds, because the
// round is the axis everything else is on. Four event types are deliberately absent from the
// per-block record (crash / spike / cexDrift / volBurst / flowTrend change the price walk itself rather than
// overlaying it), so this is the plan, and "planned" is what it says.

import { intervalBlocksOf } from "@core/intervalSeries";
import { scenarioRunId, type Competition } from "./competition";
import { finishedRunKey, finishedRunMemo } from "./finishedRuns";
import type { RunIndexEntry } from "./runArtifacts";

const HEAD_BYTES = 128 * 1024;

export interface ScheduledWindow {
  type: string;
  /** 1-based, inclusive. */
  fromRound: number;
  toRound: number;
  venue?: string;
  stable?: string;
}

export interface ScenarioSchedule {
  regime: string;
  seed: number | null;
  runId: string;
  intervalBlocks: number;
  windows: ScheduledWindow[];
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

async function loadHead(runId: string): Promise<string> {
  const res = await fetch(
    `/runs/${encodeURIComponent(runId)}/tail/events.jsonl?offset=0&limit=${HEAD_BYTES}`,
  );
  if (!res.ok) return "";
  const body = (await res.json()) as { text?: string };
  return body.text ?? "";
}

type RunPlan = Pick<ScenarioSchedule, "intervalBlocks" | "windows">;

/** The interval length and the scheduled windows off a run's head; null when it records neither. */
async function loadPlan(runId: string): Promise<RunPlan | null> {
  const head = await loadHead(runId);
  let intervalBlocks = 0;
  let windows: ScheduledWindow[] = [];
  for (const line of head.split("\n")) {
    if (!line.trim()) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // The last line of a capped read is usually torn. Nothing else to do with it.
      continue;
    }
    // Under either name: a run started before issue #140 recorded `epochBlocks` only.
    if (event.type === "run_started_realtime")
      intervalBlocks = intervalBlocksOf(event);
    if (event.type === "stress_schedule" && Array.isArray(event.events)) {
      windows = (event.events as Record<string, unknown>[]).flatMap((w) => {
        const start = num(w.startBlock);
        const end = num(w.endBlock);
        if (start === null || end === null || intervalBlocks <= 0) return [];
        return [
          {
            type: String(w.type ?? "event"),
            // The schedule's blocks are relative to the run's first block, so the round is a
            // direct division rather than an offset from the first boundary.
            fromRound: Math.max(1, Math.ceil(start / intervalBlocks)),
            toRound: Math.max(1, Math.ceil(end / intervalBlocks)),
            ...(typeof w.venue === "string" ? { venue: w.venue } : {}),
            ...(typeof w.stable === "string" ? { stable: w.stable } : {}),
          },
        ];
      });
    }
  }
  return intervalBlocks > 0 ? { intervalBlocks, windows } : null;
}

// A finished run's head is read once per page (data/finishedRuns.ts). A run in progress is read on
// every refresh: the public view serves a stress window only once it has closed.
const plans = finishedRunMemo<RunPlan>();

export async function loadSchedules(
  competition: Competition,
  index: readonly RunIndexEntry[],
): Promise<Map<string, ScenarioSchedule>> {
  const entries = await Promise.all(
    competition.file.scenarios.map(async (s) => {
      // A failed epoch has no run directory, and so no schedule to read.
      if (typeof s.runDir !== "string") return null;
      const runId = scenarioRunId(competition.id, s.runDir);
      // Keyed by runDir, which is the only unique field: a matrix can repeat (regime, seed) under
      // --repeat, and a practice period's segments can share a display label (ADR 0021 §6).
      const key = s.runDir;
      try {
        const plan = await plans(finishedRunKey(runId, index), () =>
          loadPlan(runId),
        );
        if (!plan) return null;
        return [
          key,
          { regime: s.regime, seed: s.seed, runId, ...plan },
        ] as const;
      } catch {
        // A scenario whose events were not collected simply contributes no windows.
        return null;
      }
    }),
  );
  return new Map(entries.filter((e): e is NonNullable<typeof e> => e !== null));
}

export interface OpenWindow {
  key: string;
  regime: string;
  seed: number | null;
  runId: string;
  window: ScheduledWindow;
  /** True on the round the window opens, which is the one worth calling out. */
  opening: boolean;
}

/** Every scheduled window covering a round, across the whole competition. */
export function windowsAtRound(
  schedules: Map<string, ScenarioSchedule>,
  round: number,
): OpenWindow[] {
  const out: OpenWindow[] = [];
  for (const [key, s] of schedules) {
    for (const w of s.windows) {
      if (round < w.fromRound || round > w.toRound) continue;
      out.push({
        key,
        regime: s.regime,
        seed: s.seed,
        runId: s.runId,
        window: w,
        opening: round === w.fromRound,
      });
    }
  }
  // Opening windows first: a window that has been open for three rounds is context, one that just
  // opened is the news.
  out.sort((a, b) => Number(b.opening) - Number(a.opening));
  return out;
}
