// Which world a viewer who has not chosen one is shown.
//
// It used to be the competition's *first* world, written into the selection by the world switcher
// and the standings page. A competition lists its worlds oldest first, so that was the oldest
// segment of a practice period (2026-10-05-s00, whose events.jsonl and blocks.csv are ~75 MB
// gzipped -- the agent page sat on "Loading…" for minutes) and, in the live week, epoch 1: a viewer
// who arrived after it would have watched epoch 1 for the rest of the week, because a written
// selection is kept for as long as it stays in the list.
//
// The answer is the latest world, and where possible it is not written at all: a null selection
// already means "the latest run" (runSelection.ts) -- the provider opens the index's newest run
// (runsProvider.ts resolveRun) -- and a null follows the next epoch when it starts, where a written
// id stays behind.

// No imports: the root typecheck reaches this file through its test, and runArtifacts.ts pulls in
// the dashboard-only @core alias. RunIndexEntry (runArtifacts.ts) satisfies this shape.
export interface IndexEntry {
  id: string;
  mtimeMs: number;
  live?: boolean;
  kind?: "matrix";
}

const runsOf = (index: readonly IndexEntry[]) =>
  index.filter((e) => e.kind !== "matrix");
const competitionsOf = (index: readonly IndexEntry[]) =>
  index.filter((e) => e.kind === "matrix");

/**
 * What the selection should hold for a viewer who has made no choice among `ids`, the worlds on
 * offer (see `worldsOnOffer`).
 *
 * - `null` when the provider's own default -- the index's newest run -- is one of them.
 * - otherwise the latest of them: a run in progress, else the last (a competition lists its worlds
 *   in the order they ran). This is a competition that is not the newest on disk (operator view),
 *   which has finished, so a written id cannot be left behind by a later world.
 *
 * Never the first: that is the oldest.
 */
export function defaultWorld(
  ids: readonly string[],
  index: readonly IndexEntry[],
): string | null {
  const runs = runsOf(index);
  const newest = runs[0];
  if (newest && ids.includes(newest.id)) return null;
  const live = runs.find((r) => r.live && ids.includes(r.id));
  return live?.id ?? ids[ids.length - 1] ?? null;
}

/**
 * The worlds offered beside competition `competitionId`: its own, in its order, and -- when it is
 * the newest competition on disk -- the runs in progress it does not list yet. The week's
 * matrix.json names an epoch only once the epoch has ended, so the one running is outside it, and
 * watching it is the point of live mode. An older competition is finished; a run in progress
 * belongs to a newer one and is not offered as its world.
 */
export function worldsOnOffer(
  competitionId: string,
  competitionIds: readonly string[],
  index: readonly IndexEntry[],
): string[] {
  const newestCompetition = competitionsOf(index)[0]?.id;
  const live =
    competitionId === newestCompetition
      ? runsOf(index).flatMap((r) =>
          r.live && !competitionIds.includes(r.id) ? [r.id] : [],
        )
      : [];
  return [...live, ...competitionIds];
}
