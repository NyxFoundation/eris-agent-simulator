// The world a viewer who has not chosen one is shown (dashboard/src/data/defaultWorld.ts).
//
// It used to be the competition's first world, which a competition lists oldest first: the oldest
// practice segment (a ~75 MB download that left the agent page on "Loading…" for minutes) and, in
// the live week, epoch 1 for the rest of the week.
import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultWorld,
  worldsOnOffer,
} from "../dashboard/src/data/defaultWorld.js";
import type { IndexEntry as RunIndexEntry } from "../dashboard/src/data/defaultWorld.js";

// The index is newest first (runsApi), runs and competitions interleaved.
const PRACTICE = "2026-10-08T12-40-58-168Z";
const OLDER = "2026-10-05T13-03-18-334Z";
const practiceIndex: RunIndexEntry[] = [
  { id: `${PRACTICE}/2026-11-30-s53`, mtimeMs: 9, live: true },
  { id: PRACTICE, mtimeMs: 8, kind: "matrix" },
  { id: `${PRACTICE}/2026-11-29-s52`, mtimeMs: 7 },
  { id: `${OLDER}/2026-10-05-s00`, mtimeMs: 2 },
  { id: OLDER, mtimeMs: 1, kind: "matrix" },
];
// A practice period lists the segment still running, oldest segment first.
const practiceWorlds = [
  `${OLDER}/2026-10-05-s00`,
  `${PRACTICE}/2026-11-29-s52`,
  `${PRACTICE}/2026-11-30-s53`,
];

test("a practice period: no write, so the provider's newest run (the live segment) is shown", () => {
  const ids = worldsOnOffer(PRACTICE, practiceWorlds, practiceIndex);
  assert.equal(defaultWorld(ids, practiceIndex), null);
});

test("never the competition's first world, which is its oldest", () => {
  const ids = worldsOnOffer(PRACTICE, practiceWorlds, practiceIndex);
  assert.notEqual(defaultWorld(ids, practiceIndex), practiceWorlds[0]);
});

// The live week: matrix.json names an epoch only once it has ended, so the running one is outside.
const WEEK = "matrix-live";
const weekIndex: RunIndexEntry[] = [
  { id: "live/e03", mtimeMs: 30, live: true },
  { id: WEEK, mtimeMs: 29, kind: "matrix" },
  { id: "live/e02", mtimeMs: 20 },
  { id: "live/e01", mtimeMs: 10 },
  ...practiceIndex.map((e) => ({ ...e, live: undefined })),
];
const weekWorlds = ["live/e01", "live/e02"];

test("the live week: the running epoch, unlisted, is offered, and null follows it", () => {
  const ids = worldsOnOffer(WEEK, weekWorlds, weekIndex);
  assert.deepEqual(ids, ["live/e03", "live/e01", "live/e02"]);
  assert.equal(defaultWorld(ids, weekIndex), null);
});

test("between epochs: the last ended epoch is the newest run, still no write", () => {
  const between = weekIndex.filter((e) => e.id !== "live/e03");
  const ids = worldsOnOffer(WEEK, weekWorlds, between);
  assert.equal(defaultWorld(ids, between), null);
});

test("an older competition (operator view): its last world, and no run in progress elsewhere", () => {
  const ids = worldsOnOffer(PRACTICE, practiceWorlds.slice(0, 2), weekIndex);
  assert.deepEqual(ids, practiceWorlds.slice(0, 2));
  assert.equal(defaultWorld(ids, weekIndex), `${PRACTICE}/2026-11-29-s52`);
});

test("an older competition with its own run in progress: that run", () => {
  const index: RunIndexEntry[] = [
    { id: "other/r1", mtimeMs: 5 },
    { id: "c/w2", mtimeMs: 4, live: true },
    { id: "c/w1", mtimeMs: 3 },
    { id: "c", mtimeMs: 2, kind: "matrix" },
  ];
  assert.equal(defaultWorld(["c/w1", "c/w2"], index), "c/w2");
});

test("nothing on offer: null", () => {
  assert.equal(defaultWorld([], []), null);
});
