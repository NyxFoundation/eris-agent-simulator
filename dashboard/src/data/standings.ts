// The competition standings, under the rule the competition is scored by (rules §4.4, ADR 0023):
//
//   per epoch (one scenario run)   P = V_K − V_0;   T = 50 + 10 (P − μ) / σ over the field
//   across epochs                  Score = Σ w_s T / Σ w_s,  w_s linear 1 → 1.5 on the epoch's order
//
// The arithmetic is imported from core rather than reimplemented — two implementations of one
// ranking is two answers to "who won" with no way to tell which is the real one (see the vite
// alias note). What this file owns is the mapping from a competition's artifacts onto P.

import {
  scoreCompetition,
  type AgentEpoch,
  type AgentResult,
  type EpochInput,
  type EpochResult,
} from "@core/scoring/deviationScore";
import { epochPnlFromSeries } from "@core/scoring/epochPnl";
import {
  INTERVALS_FILENAME,
  LEGACY_INTERVALS_FILENAME,
  intervalSeriesOf,
} from "@core/intervalSeries";
import {
  practiceReturns,
  type PracticeEnds,
} from "@core/scoring/practiceReturn";
import type {
  Competition,
  CompetitionScenario,
  ScenarioAgentResult,
} from "./competition";
import { scenarioAgents, scenarioLabel, scenarioRunId } from "./competition";
import { finishedRunKey, finishedRunMemo } from "./finishedRuns";
import { listRuns, loadRunHeader } from "./runArtifacts";
import { parseManifestParticipants } from "./manifestRoster";
import type { RunIndexEntry, RunSummary } from "./runArtifacts";
import { scenarioAgentEnds, scenarioAgentP } from "./scenarioP";

// ---------------------------------------------------------------------------
// per-scenario boundary series

/** One scenario's value at every interval boundary, by agent. Absent when its summary could not load. */
export interface ScenarioRounds {
  regime: string;
  seed: number | null;
  runId: string;
  /** agent -> value at each boundary, index 0 the epoch's start. Empty for a run still in progress. */
  valuesByAgent: Record<string, Array<number | null>>;
  /** Agents the summary marks as the benchmark (§4.3): valued, shown, never in the population. */
  baselineIds: string[];
  /** Transactions included per agent in this run, and how many of them reverted (summary.json). */
  txByAgent: Record<string, number>;
  revertsByAgent: Record<string, number>;
  /**
   * agent -> wallet address (lower-case), from summary.json or the roster event of a run in
   * progress. What lets a participant find their own agent by the one identity they are sure of
   * (issue #84 G).
   */
  addressByAgent: Record<string, string>;
}

/**
 * Identity, not display. `runDir` is the one field guaranteed unique across a competition's
 * scenarios — a matrix can repeat (regime, seed) under `--repeat`, and a practice period's segments
 * (ADR 0021 §6) can share a label when several fall in the same hour.
 */
function scenarioKey(s: { runDir?: string; s?: number }): string {
  return s.runDir ?? `#${s.s ?? "?"}`;
}

/**
 * The boundary series of a run still in progress, off the artifacts the coordinator writes *as*
 * boundaries are read (core/src/realtime/liveScoring.ts): intervals.jsonl, one line per boundary with
 * every agent's value. summary.json only exists at the end, and on the practice devnet the end of
 * a segment is midnight -- without this the whole day would be empty until then (ADR 0021 §3 is
 * what makes the values exist live in the first place).
 *
 * A segment's own intervals.jsonl starts at its first boundary, so the interval that straddles the
 * rollover is not in it until the segment closes and summary.json carries the previous boundary in.
 *
 * A coordinator started before issue #140 writes the same lines to epochs.jsonl, and the practice
 * period's runs until it restarts; that name is read when the new one is not there.
 */
// Which of the two names a run's live series answered under, once one has. Probing the new name
// first on every refresh of a run that only has the old one would 404 once per poll for the life
// of the practice period's coordinator.
const liveSeriesFileByRun = new Map<string, string>();

async function loadLiveSeries(
  runId: string,
): Promise<
  Pick<ScenarioRounds, "valuesByAgent" | "baselineIds" | "addressByAgent">
> {
  const base = `/runs/${encodeURIComponent(runId)}`;
  const fetchText = (file: string) =>
    fetch(`${base}/${file}`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
  const fetchSeries = async (): Promise<string> => {
    const known = liveSeriesFileByRun.get(runId);
    if (known) return (await fetchText(known)) ?? "";
    for (const file of [INTERVALS_FILENAME, LEGACY_INTERVALS_FILENAME]) {
      const text = await fetchText(file);
      if (text === null) continue;
      liveSeriesFileByRun.set(runId, file);
      return text;
    }
    return "";
  };
  const [intervalsText, head, manifestText] = await Promise.all([
    fetchSeries(),
    loadRunHeader(runId),
    fetchText("manifest.json"),
  ]);
  const boundaries: Record<string, number | null>[] = [];
  for (const line of intervalsText.split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as {
        values?: Record<string, number | null>;
      };
      if (row.values && typeof row.values === "object")
        boundaries.push(row.values);
    } catch {
      // the last line may still be being written
    }
  }
  const ids = new Set<string>();
  for (const b of boundaries) for (const id of Object.keys(b)) ids.add(id);
  const valuesByAgent: Record<string, Array<number | null>> = {};
  for (const id of ids)
    valuesByAgent[id] = boundaries.map((b) =>
      typeof b[id] === "number" ? (b[id] as number) : null,
    );
  const baselineIds: string[] = [];
  const addressByAgent: Record<string, string> = {};
  // The last roster event: a registration that arrives mid-period re-emits the full roster.
  for (const event of head) {
    if (event.type !== "agents_registered") continue;
    const agents = event.agents as
      | { id: string; address?: string; baseline?: boolean }[]
      | undefined;
    baselineIds.length = 0;
    for (const a of agents ?? []) {
      if (a.baseline) baselineIds.push(a.id);
      if (typeof a.address === "string")
        addressByAgent[a.id] = a.address.toLowerCase();
    }
  }
  // The head is only the first 128 KB, and a mid-period registration re-emits the roster far past
  // it (7 MB in, on the practice devnet: issue #181). manifest.json is rewritten with the full roster
  // on the same registration and is served to the public view, so where it parses it is the roster.
  const participants = parseManifestParticipants(manifestText);
  if (participants) {
    baselineIds.length = 0;
    for (const a of participants) {
      if (a.baseline) baselineIds.push(a.id);
      if (a.address) addressByAgent[a.id] = a.address.toLowerCase();
    }
  }
  return { valuesByAgent, baselineIds, addressByAgent };
}

type SummaryRounds = Omit<ScenarioRounds, "regime" | "seed" | "runId">;

const summaryRounds = finishedRunMemo<SummaryRounds>();

/** What the standings take from a run's summary.json; null when it has none (yet). */
async function loadSummaryRounds(
  runId: string,
): Promise<SummaryRounds | null> {
  const res = await fetch(`/runs/${encodeURIComponent(runId)}/summary.json`);
  if (!res.ok) return null;
  const summary = (await res.json()) as RunSummary;
  const valuesByAgent =
    intervalSeriesOf(summary.valueSeries)?.valuesByAgent ?? {};
  const baselineIds = (summary.agents ?? [])
    .filter((a) => a.baseline)
    .map((a) => a.id);
  const txByAgent: Record<string, number> = {};
  const revertsByAgent: Record<string, number> = {};
  const addressByAgent: Record<string, string> = {};
  for (const a of summary.agents ?? []) {
    txByAgent[a.id] = a.includedTxCount ?? 0;
    revertsByAgent[a.id] = a.revertCount ?? 0;
    if (typeof a.address === "string")
      addressByAgent[a.id] = a.address.toLowerCase();
  }
  return {
    valuesByAgent,
    baselineIds,
    txByAgent,
    revertsByAgent,
    addressByAgent,
  };
}

/**
 * Load the boundary series behind every scenario of a competition. A standing "through round k"
 * is P = V_k − V_0 on exactly these values, so scrubbing replays the score rather than
 * approximating it.
 */
export async function loadCompetitionRounds(
  competition: Competition,
): Promise<Map<string, ScenarioRounds>> {
  // A period's current segment has no summary.json until it rolls (ADR 0021 §6), so on a live
  // period one scenario always 404s. That is "still running", not "never collected".
  const index = await listRuns().catch((): RunIndexEntry[] => []);
  const live = new Set(index.filter((r) => r.live).map((r) => r.id));
  const entries = await Promise.all(
    competition.file.scenarios.map(async (s) => {
      // An epoch the runner recorded as failed has no run directory and nothing to load; it keeps
      // its ordinal in the standings (out of S for everyone, §4.4.2) and simply has no rounds.
      if (typeof s.runDir !== "string") return null;
      const runId = scenarioRunId(competition.id, s.runDir);
      const empty: ScenarioRounds = {
        regime: s.regime,
        seed: s.seed,
        runId,
        valuesByAgent: {},
        baselineIds: [],
        txByAgent: {},
        revertsByAgent: {},
        addressByAgent: {},
      };
      try {
        // A finished scenario's summary is read once per page (data/finishedRuns.ts).
        const fromSummary = await summaryRounds(
          finishedRunKey(runId, index),
          () => loadSummaryRounds(runId),
        );
        if (!fromSummary) {
          if (!live.has(runId)) return null;
          // Still running: the boundaries read so far are its series, and today's rounds count.
          const series = await loadLiveSeries(runId);
          return [scenarioKey(s), { ...empty, ...series }] as const;
        }
        return [
          scenarioKey(s),
          { regime: s.regime, seed: s.seed, runId, ...fromSummary },
        ] as const;
      } catch {
        // A scenario whose run dir was not collected has no series. Its stored P still ranks it —
        // dropping the scenario instead would silently change the standings.
        return null;
      }
    }),
  );
  return new Map(entries.filter((e): e is NonNullable<typeof e> => e !== null));
}

// ---------------------------------------------------------------------------
// P per scenario

/**
 * One scenario's P per agent, optionally as of a round rather than at the end.
 *
 * `throughRound` reads V_k off the boundary series, which is what makes the standings scrubbable:
 * at round k the epoch's P is V_k − V_0 and the field is standardised on exactly that. A scenario
 * shorter than k is *not* dropped — its world ended, so its final value is its result and removing
 * it would move the standings for a reason that is not a result. `ended` says so.
 *
 * At the end, P is the summary's own figure (`pnlUsdc`, each end at its own marks; falling back to
 * the series' ends, then to netPnlUsdc for a run recorded before either existed).
 */
function scenarioPnl(
  scenario: CompetitionScenario,
  rounds: Map<string, ScenarioRounds>,
  throughRound: number | null,
  practice: boolean,
): {
  pnlByAgent: Record<string, number>;
  benchmarkIds: string[];
  ended: boolean;
  /** Practice only: agents with ends on the day that the capital floor left out. */
  belowFloor: string[];
} {
  const series = rounds.get(scenarioKey(scenario));
  const pnlByAgent: Record<string, number> = {};
  const benchmarkIds = new Set<string>(series?.baselineIds ?? []);
  const stored = scenarioAgents(scenario);
  for (const a of stored) if (a.baseline) benchmarkIds.add(a.id);
  let ended = false;
  // A scenario still running has no agents in the index yet (a segment's entry is closed at
  // rollover), so the field is whoever has a value in the live series.
  const agents: Array<
    Pick<ScenarioAgentResult, "id"> & Partial<ScenarioAgentResult>
  > =
    stored.length > 0
      ? stored
      : Object.keys(series?.valuesByAgent ?? {}).map((id) => ({ id }));

  // The practice period ranks on each agent's return rather than its USDC (practiceReturn.ts): the
  // same two ends, a different quotient, so both paths below collect ends and convert once.
  const ends: Record<string, PracticeEnds> = {};
  const settle = () => {
    if (!practice)
      return {
        pnlByAgent,
        benchmarkIds: [...benchmarkIds],
        ended,
        belowFloor: [],
      };
    const r = practiceReturns(ends, [...benchmarkIds]);
    return {
      pnlByAgent: r.returnByAgent,
      benchmarkIds: [...benchmarkIds],
      ended,
      belowFloor: Object.entries(r.notPlaced)
        .filter(([, why]) => why === "below-capital-floor")
        .map(([id]) => id),
    };
  };

  if (throughRound !== null) {
    if (!series) return settle();
    for (const agent of agents) {
      const values = series.valuesByAgent[agent.id];
      if (!values || values.length < 2) continue;
      const last = values.length - 1;
      if (last <= throughRound) ended = true;
      const upTo = Math.min(throughRound, last);
      if (upTo <= 0) continue;
      const start = values[0];
      const now = values[upTo];
      if (start === null || now === null) continue;
      pnlByAgent[agent.id] = now - start;
      ends[agent.id] = { initialValueUsdc: start, finalValueUsdc: now };
    }
    return settle();
  }

  for (const agent of agents) {
    // The series, when it holds the agent, is the whole answer -- P or "not placed". Only a
    // scenario with no series reads the stored number (scenarioP.ts says why).
    const values = series?.valuesByAgent[agent.id];
    if (practice) {
      const e = scenarioAgentEnds(agent, values);
      if (e !== undefined) ends[agent.id] = e;
      continue;
    }
    const p = scenarioAgentP(agent, values);
    if (p !== undefined) pnlByAgent[agent.id] = p;
  }
  return settle();
}

/**
 * A practice period (ADR 0021): one continuous world cut into daily segments. Ranked on returns with
 * every day weighted 1 (core/src/scoring/practiceReturn.ts). A single continuous run -- a local
 * `sim:realtime` -- is not one: every agent in it starts from the same funding, where USDC and
 * returns rank identically, and it keeps the competition's arithmetic.
 */
export function isPracticePeriod(file: {
  resetUnit?: string;
  segmentHours?: number;
}): boolean {
  return file.resetUnit === "continuous" && (file.segmentHours ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// standings

export interface Standings {
  k: number;
  /**
   * What P is in `rows[].epochs[].pnl` and `benchmarkPnl`: USDC (the competition, §4.4.1), or a
   * return, V_K / V_0 − 1 (a practice period, practiceReturn.ts).
   */
  pnlUnit: "usdc" | "return";
  /**
   * Practice only: agent -> ordinals it was left out of for starting the day with less than the
   * capital floor. Separate from `unscoredByAgent`, whose reason is a different fact.
   */
  belowFloorByAgent: Record<string, number[]>;
  /** Ordinals that entered the score (σ > 0 and valid). */
  S: number[];
  /** Sorted by rank (§4.6). */
  rows: AgentResult[];
  epochs: Array<
    EpochResult & { regime: string; seed: number | null; label: string }
  >;
  regimes: string[];
  agentIds: string[];
  /** agent -> wallet address (lower-case), wherever a scenario recorded one. */
  addressByAgent: Record<string, string>;
  /**
   * agent -> ordinals the record holds it in but did not place it in (no V_0: registered mid-way,
   * ADR 0021 §2). Said beside the standing, so "1 epoch scored" on a two-day period has a reason.
   */
  unscoredByAgent: Record<string, number[]>;
  /** The round these standings are as of, or null for the finished result. */
  throughRound: number | null;
  /** Scenarios whose world had already ended at that round — counted, never silently dropped. */
  endedScenarios: number;
  /** Net PnL (final marks) summed across every scenario. Defined only at a run's end. */
  netPnlByAgent: Record<string, number>;
  /** Mean T per regime, per agent — the regime columns. Not a second ranking: an explanation. */
  tByRegime: Record<string, Record<string, number>>;
  /** The benchmark's P per epoch ordinal (§4.3: shown, never scored). */
  benchmarkPnl: Record<string, Record<number, number>>;
  /**
   * Facts the runner recorded beside an agent's numbers, over every scenario (rules §4.4.2: a
   * process that exited early, a fee-cap violation, unlogged transactions). Shown, never scored.
   */
  flagsByAgent: Record<string, string[]>;
  /** Rules §2.2: which participant unit each agent is a submission of. Empty when the roster has none. */
  participantOf: Record<string, string>;
  /** Activity, summed over the scenarios that have a summary: included transactions, and reverts. */
  txCountByAgent: Record<string, number>;
  revertCountByAgent: Record<string, number>;
}

/** A participant unit's row (rules §2.2): its agents, and the one whose score counts. */
export interface ParticipantRow {
  participant: string;
  rank: number;
  /** The higher-scoring submission; its score is the unit's. */
  counted: AgentResult;
  agents: AgentResult[];
}

/**
 * The standings folded to participant units: a unit with more than one agent is ranked on its
 * better one. Only the practice period has such units -- the live week runs one agent per unit
 * (rules §2.2), so there the fold changes nothing. Agents with no participant
 * recorded are units of their own. Ties keep the agents' order, which is already the §4.6 order.
 */
export function participantStandings(standings: Standings): ParticipantRow[] {
  const groups = new Map<string, AgentResult[]>();
  for (const row of standings.rows) {
    const unit = standings.participantOf[row.id] ?? row.id;
    groups.set(unit, [...(groups.get(unit) ?? []), row]);
  }
  const rows = [...groups].map(([participant, agents]) => {
    // rows are in rank order, so the first agent of a unit is its best.
    const counted = agents[0];
    return { participant, counted, agents };
  });
  rows.sort((a, b) => a.counted.rank - b.counted.rank);
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

function ordinalOf(scenario: CompetitionScenario, index: number): number {
  return scenario.s ?? index + 1;
}

export function buildStandings(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  throughRound: number | null = null,
): Standings {
  const scenarios = competition.file.scenarios;
  const k = Math.max(
    competition.file.k ?? 0,
    ...scenarios.map((s, i) => ordinalOf(s, i)),
    1,
  );
  const practice = isPracticePeriod(competition.file);
  let endedScenarios = 0;
  const belowFloorByAgent: Record<string, number[]> = {};
  const epochs: EpochInput[] = scenarios.map((s, i) => {
    const { pnlByAgent, benchmarkIds, ended, belowFloor } = scenarioPnl(
      s,
      rounds,
      throughRound,
      practice,
    );
    if (ended) endedScenarios += 1;
    for (const id of belowFloor)
      belowFloorByAgent[id] = [...(belowFloorByAgent[id] ?? []), ordinalOf(s, i)];
    return { s: ordinalOf(s, i), pnlByAgent, benchmarkIds };
  });
  const scored = scoreCompetition({
    epochs,
    k,
    weighting: practice ? "equal" : "linear",
  });

  const regimes: string[] = [];
  const agentIds: string[] = [];
  const netPnlByAgent: Record<string, number> = {};
  const flagsByAgent: Record<string, string[]> = {};
  const participantOf: Record<string, string> = {};
  const unscoredByAgent: Record<string, number[]> = {};
  scenarios.forEach((s, i) => {
    if (!regimes.includes(s.regime)) regimes.push(s.regime);
    for (const agent of scenarioAgents(s)) {
      if (agent.baseline) continue;
      if (!agentIds.includes(agent.id)) agentIds.push(agent.id);
      if (agent.netPnlUsdc !== undefined && agent.scored !== false)
        netPnlByAgent[agent.id] =
          (netPnlByAgent[agent.id] ?? 0) + agent.netPnlUsdc;
      if (agent.scored === false)
        unscoredByAgent[agent.id] = [
          ...(unscoredByAgent[agent.id] ?? []),
          ordinalOf(s, i),
        ];
      for (const flag of agent.flags ?? []) {
        const list = flagsByAgent[agent.id] ?? [];
        if (!list.includes(flag)) list.push(flag);
        flagsByAgent[agent.id] = list;
      }
      if (agent.participant) participantOf[agent.id] = agent.participant;
    }
  });
  // A field that only exists in a live series (the practice devnet's current day) is still a field.
  for (const row of scored.agents)
    if (!agentIds.includes(row.id)) agentIds.push(row.id);
  const txCountByAgent: Record<string, number> = {};
  const revertCountByAgent: Record<string, number> = {};
  const addressByAgent: Record<string, string> = {};
  for (const s of scenarios) {
    const series = rounds.get(scenarioKey(s));
    if (!series) continue;
    for (const [id, n] of Object.entries(series.txByAgent))
      txCountByAgent[id] = (txCountByAgent[id] ?? 0) + n;
    for (const [id, n] of Object.entries(series.revertsByAgent))
      revertCountByAgent[id] = (revertCountByAgent[id] ?? 0) + n;
    for (const [id, address] of Object.entries(series.addressByAgent))
      addressByAgent[id] = address;
  }

  const byOrdinal = new Map(scenarios.map((s, i) => [ordinalOf(s, i), s]));
  const regimeOf = new Map([...byOrdinal].map(([o, s]) => [o, s.regime]));
  const tByRegime: Standings["tByRegime"] = {};
  for (const row of scored.agents) {
    const lists = new Map<string, number[]>();
    for (const e of row.epochs) {
      const regime = regimeOf.get(e.s) ?? "?";
      lists.set(regime, [...(lists.get(regime) ?? []), e.t]);
    }
    tByRegime[row.id] = Object.fromEntries(
      [...lists].map(([r, ts]) => [
        r,
        ts.reduce((a, b) => a + b, 0) / ts.length,
      ]),
    );
  }

  const benchmarkPnl: Standings["benchmarkPnl"] = {};
  for (const e of scored.epochs)
    for (const [id, p] of Object.entries(e.benchmarkPnl)) {
      benchmarkPnl[id] = { ...(benchmarkPnl[id] ?? {}), [e.s]: p };
    }

  return {
    k,
    pnlUnit: practice ? "return" : "usdc",
    belowFloorByAgent,
    S: scored.S,
    rows: scored.agents,
    // scoreCompetition returns the epochs sorted by ordinal, which need not be the scenarios' order.
    epochs: scored.epochs.map((e) => {
      const s = byOrdinal.get(e.s)!;
      return { ...e, regime: s.regime, seed: s.seed, label: scenarioLabel(s) };
    }),
    regimes,
    agentIds,
    addressByAgent,
    unscoredByAgent,
    throughRound,
    endedScenarios,
    netPnlByAgent,
    tByRegime,
    benchmarkPnl,
    flagsByAgent,
    participantOf,
    txCountByAgent,
    revertCountByAgent,
  };
}

// ---------------------------------------------------------------------------
// the epoch axis: the standings as they stood after each completed epoch
//
// The round cursor replays a competition round by round inside every scenario at once. The live
// week's unit of change is the epoch (rules §4.7.1: the standings update as each one completes), so
// the standings also have to be readable "after epoch s": that is where the rank change since the
// previous epoch and the score-by-epoch chart come from. Same arithmetic, a prefix of the epochs.

/** Ordinals of the scenarios that have a result to score (a summary, or a live series). */
export function completedOrdinals(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
): number[] {
  return competition.file.scenarios
    .map((s, i) => ({ s, ordinal: ordinalOf(s, i) }))
    .filter(
      ({ s }) =>
        scenarioAgents(s).length > 0 ||
        Object.keys(rounds.get(scenarioKey(s))?.valuesByAgent ?? {}).length > 0,
    )
    .map(({ ordinal }) => ordinal)
    .sort((a, b) => a - b);
}

/** The standings over the epochs with ordinal ≤ s. k is kept, so the weights do not move. */
export function standingsThroughEpoch(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  s: number,
): Standings {
  const scenarios = competition.file.scenarios.filter(
    (sc, i) => ordinalOf(sc, i) <= s,
  );
  return buildStandings(
    { ...competition, file: { ...competition.file, scenarios } },
    rounds,
    null,
  );
}

/**
 * One epoch on its own: the field ranked on that epoch's T alone, which is the number it contributes
 * to the Score. A practice period reads it as "the standings for one day". Same buildStandings over
 * a one-scenario competition, so the day's T is the period score's T for that day by construction
 * (T depends only on its own epoch's field), not a second computation of it.
 */
export function standingsForEpoch(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  s: number,
  throughRound: number | null = null,
): Standings {
  const scenarios = competition.file.scenarios.filter(
    (sc, i) => ordinalOf(sc, i) === s,
  );
  return buildStandings(
    { ...competition, file: { ...competition.file, scenarios } },
    rounds,
    throughRound,
  );
}

/**
 * The days of a practice period that have something to rank, newest first. `live` is the day still
 * running: a live series and no closed record yet, so its ranking is provisional.
 */
export function practiceDays(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
): { s: number; label: string; live: boolean }[] {
  if (competition.fromSingleRun || !isPracticePeriod(competition.file)) return [];
  const scenarios = competition.file.scenarios;
  return completedOrdinals(competition, rounds)
    .map((s) => {
      const scenario = scenarios.find((sc, i) => ordinalOf(sc, i) === s);
      return {
        s,
        label: scenario ? scenarioLabel(scenario) : `#${s}`,
        live: scenario !== undefined && scenarioAgents(scenario).length === 0,
      };
    })
    .reverse();
}

/**
 * Rank change since the previous completed epoch (positive = moved up). Null when there is no
 * previous epoch, or the agent was not ranked in it. This is the standings' default Δ; the
 * round-cursor Δ (`rankMoves`) takes over while the cursor is scrubbing.
 */
export function epochRankMoves(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  standings: Standings,
): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const done = completedOrdinals(competition, rounds);
  if (done.length < 2) {
    for (const row of standings.rows) out.set(row.id, null);
    return out;
  }
  const before = standingsThroughEpoch(competition, rounds, done[done.length - 2]);
  const wasAt = new Map(before.rows.map((r) => [r.id, r.rank]));
  for (const row of standings.rows) {
    const was = wasAt.get(row.id);
    out.set(row.id, was === undefined ? null : was - row.rank);
  }
  return out;
}

export interface ScoreRace {
  /** Completed ordinals, ascending: the x axis. */
  ordinals: number[];
  /** agent -> Score after each ordinal (null where the agent had not been placed yet). */
  series: Record<string, Array<number | null>>;
  /** Agents in final rank order, for choosing which lines to emphasise. */
  order: string[];
}

/** Cumulative Score after each completed epoch, for the score-by-epoch chart. */
export function scoreRace(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  standings: Standings,
): ScoreRace {
  const ordinals = completedOrdinals(competition, rounds);
  const series: Record<string, Array<number | null>> = {};
  for (const row of standings.rows) series[row.id] = ordinals.map(() => null);
  ordinals.forEach((s, i) => {
    const at = standingsThroughEpoch(competition, rounds, s);
    for (const row of at.rows) {
      if (!series[row.id]) series[row.id] = ordinals.map(() => null);
      series[row.id][i] = row.score;
    }
  });
  return { ordinals, series, order: standings.rows.map((r) => r.id) };
}

/**
 * Where each agent stood one round earlier, so the standings can show the move.
 *
 * At round 1 there is no previous round and every move is undefined rather than zero — zero would
 * claim the field started in the order it happens to be in.
 */
export function rankMoves(
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  standings: Standings,
): Map<string, number | null> {
  const at = standings.throughRound;
  const out = new Map<string, number | null>();
  if (at === null || at <= 1) {
    for (const row of standings.rows) out.set(row.id, null);
    return out;
  }
  const before = buildStandings(competition, rounds, at - 1);
  const wasAt = new Map(before.rows.map((r) => [r.id, r.rank]));
  for (const row of standings.rows) {
    const was = wasAt.get(row.id);
    // Positive = moved up the table (a smaller rank).
    out.set(row.id, was === undefined ? null : was - row.rank);
  }
  return out;
}

// ---------------------------------------------------------------------------
// the standing explained — why an agent sits where it does

export interface AgentStandingDetail {
  id: string;
  /** Every epoch the agent was scored in, with the scenario's name. */
  epochs: Array<AgentEpoch & { label: string; regime: string }>;
  tMean: number;
  /** The first tie-break (§4.6): the spread of the agent's own T series. */
  tStd: number;
  /** The second tie-break: the agent's worst epoch. */
  worstT: number;
  byRegime: { regime: string; epochs: number; tMean: number; tStd: number }[];
  /** Scenarios the agent ended with an asset value of zero or below (§4.5: bankrupt, no floor). */
  bankruptIn: { label: string; finalValueUsdc: number }[];
}

function meanOf(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function stdOf(xs: number[]): number {
  const m = meanOf(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}

export function decomposeAgent(
  agentId: string,
  competition: Competition,
  rounds: Map<string, ScenarioRounds>,
  standings: Standings,
): AgentStandingDetail | null {
  const row = standings.rows.find((r) => r.id === agentId);
  if (!row || row.epochs.length === 0) return null;
  const scenarios = competition.file.scenarios;
  const byOrdinal = new Map(scenarios.map((s, i) => [ordinalOf(s, i), s]));
  const epochs = row.epochs.map((e) => {
    const s = byOrdinal.get(e.s);
    return {
      ...e,
      label: s ? scenarioLabel(s) : `s${e.s}`,
      regime: s?.regime ?? "?",
    };
  });
  const perRegime = new Map<string, number[]>();
  for (const e of epochs)
    perRegime.set(e.regime, [...(perRegime.get(e.regime) ?? []), e.t]);
  const bankruptIn: AgentStandingDetail["bankruptIn"] = [];
  for (const s of scenarios) {
    const values = rounds.get(scenarioKey(s))?.valuesByAgent[agentId];
    const final = values
      ? epochPnlFromSeries(values)?.finalValueUsdc
      : scenarioAgents(s).find((a) => a.id === agentId)?.finalValueUsdc;
    if (typeof final === "number" && final <= 0)
      bankruptIn.push({ label: scenarioLabel(s), finalValueUsdc: final });
  }
  const ts = epochs.map((e) => e.t);
  return {
    id: agentId,
    epochs,
    tMean: meanOf(ts),
    tStd: stdOf(ts),
    worstT: Math.min(...ts),
    byRegime: [...perRegime.entries()].map(([regime, list]) => ({
      regime,
      epochs: list.length,
      tMean: meanOf(list),
      tStd: stdOf(list),
    })),
    bankruptIn,
  };
}
