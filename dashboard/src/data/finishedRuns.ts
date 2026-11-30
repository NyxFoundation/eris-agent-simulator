// Reads of a finished run, kept for as long as the page is open.
//
// The standings snapshot reads every scenario's summary.json and events.jsonl head, and while the
// competition is in progress it refreshes every few seconds (useSnapshot's live poll). For a
// practice period of 57 segments that was ~114 requests a refresh, re-reading files that cannot
// change: measured on 2026-11-30, one open agent page sent 600-1,000 requests in 30 s. Only the run
// in progress has anything new to say.
//
// A run is finished when the index lists it without `live`: runsApi lists a run as finished from the
// moment its summary.json exists, with that file's mtime. The mtime is in the key, so a summary
// that is rewritten (a crashed segment closed after the fact) is read again.

// No imports, for the same reason as defaultWorld.ts: the root typecheck reaches this file through
// its test. RunIndexEntry (runArtifacts.ts) satisfies this shape.
interface IndexEntry {
  id: string;
  mtimeMs: number;
  live?: boolean;
  kind?: "matrix";
}

/** The cache key for `runId`'s reads, or null while they may still change (live, or not listed). */
export function finishedRunKey(
  runId: string,
  index: readonly IndexEntry[],
): string | null {
  const entry = index.find((e) => e.id === runId);
  if (!entry || entry.live || entry.kind === "matrix") return null;
  return `${runId}@${entry.mtimeMs}`;
}

/** Enough for every scenario of the live week's 60 epochs and the practice periods listed beside it. */
const MAX_ENTRIES = 512;

/**
 * A cache of one kind of read. With a null key the read goes through every time. A read that fails
 * or finds nothing (null) is not kept, so an absent file is asked for again on the next refresh.
 */
export function finishedRunMemo<T>(): (
  key: string | null,
  load: () => Promise<T | null>,
) => Promise<T | null> {
  const cache = new Map<string, Promise<T | null>>();
  return (key, load) => {
    if (key === null) return load();
    const cached = cache.get(key);
    if (cached) return cached;
    const loading = load();
    cache.set(key, loading);
    loading.then(
      (value) => {
        if (value === null) cache.delete(key);
      },
      () => cache.delete(key),
    );
    while (cache.size > MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return loading;
  };
}
