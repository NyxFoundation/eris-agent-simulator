// Reads of a finished run are kept for the page's life (dashboard/src/data/finishedRuns.ts): the
// standings snapshot refreshes every few seconds while a competition is in progress, and re-read
// every scenario's summary.json and events.jsonl head each time -- ~114 requests a refresh for a
// practice period of 57 segments, for files that cannot change.
import test from "node:test";
import assert from "node:assert/strict";
import {
  finishedRunKey,
  finishedRunMemo,
} from "../dashboard/src/data/finishedRuns.js";
import type { IndexEntry as RunIndexEntry } from "../dashboard/src/data/defaultWorld.js";

const index: RunIndexEntry[] = [
  { id: "p/s53", mtimeMs: 30, live: true },
  { id: "p", mtimeMs: 29, kind: "matrix" },
  { id: "p/s52", mtimeMs: 20 },
];

test("a finished run is keyed by its summary's mtime; a live, unlisted or matrix entry is not", () => {
  assert.equal(finishedRunKey("p/s52", index), "p/s52@20");
  assert.equal(finishedRunKey("p/s53", index), null);
  assert.equal(finishedRunKey("p/s99", index), null);
  assert.equal(finishedRunKey("p", index), null);
});

test("a rewritten summary (new mtime) is a new key, so it is read again", () => {
  const rewritten = index.map((e) =>
    e.id === "p/s52" ? { ...e, mtimeMs: 21 } : e,
  );
  assert.notEqual(
    finishedRunKey("p/s52", rewritten),
    finishedRunKey("p/s52", index),
  );
});

test("a finished run's read happens once, however many refreshes ask", async () => {
  const memo = finishedRunMemo<number>();
  let reads = 0;
  const load = async () => ++reads;
  for (let i = 0; i < 5; i++) assert.equal(await memo("p/s52@20", load), 1);
  assert.equal(reads, 1);
});

test("concurrent refreshes share one read", async () => {
  const memo = finishedRunMemo<number>();
  let reads = 0;
  const load = async () => ++reads;
  await Promise.all([memo("k", load), memo("k", load), memo("k", load)]);
  assert.equal(reads, 1);
});

test("a run that may still change (null key) is read every time", async () => {
  const memo = finishedRunMemo<number>();
  let reads = 0;
  const load = async () => ++reads;
  await memo(null, load);
  await memo(null, load);
  assert.equal(reads, 2);
});

test("nothing found, or a failed read, is asked for again", async () => {
  const memo = finishedRunMemo<number>();
  let reads = 0;
  assert.equal(
    await memo("k", async () => {
      reads++;
      return null;
    }),
    null,
  );
  await assert.rejects(
    memo("k", async () => {
      reads++;
      throw new Error("network");
    }),
  );
  assert.equal(
    await memo("k", async () => {
      reads++;
      return 7;
    }),
    7,
  );
  assert.equal(reads, 3);
});
