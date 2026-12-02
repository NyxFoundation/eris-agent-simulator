// The scenario board places every node by arithmetic (dashboard/src/components/worldLayout.ts), so
// nothing at render time notices when two of them land on the same spot. That is how a field of 56
// wallets came to be drawn under the block panel: the third wallet column (taken past 48) ran from
// x 516 to 748 and the chain was fixed at x 534, so the wallets and the block were drawn on top of
// each other. These checks hold the board's geometry for every field size the competition can have.
import test from "node:test";
import assert from "node:assert/strict";
import {
  layoutWorld,
  type Box,
} from "../dashboard/src/components/worldLayout.js";

const VENUES = [
  "uniswap",
  "balancer",
  "curve",
  "gmx",
  "aave",
  "lst",
  "liquity",
];

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function field(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `agent-${i}`);
}

test("no wallet is drawn under the block panel or a venue, at any field size", () => {
  for (let n = 1; n <= 80; n++) {
    const layout = layoutWorld(field(n), VENUES);
    for (const [id, box] of layout.agents) {
      assert.ok(
        !overlaps(box, layout.chain),
        `${n} wallets: ${id} (x ${box.x}–${box.x + box.w}) overlaps the block panel (x ${layout.chain.x})`,
      );
      for (const [venue, vbox] of layout.venues)
        assert.ok(!overlaps(box, vbox), `${n} wallets: ${id} overlaps ${venue}`);
    }
  }
});

test("wires turn between the columns they join, and the board holds every node", () => {
  for (const n of [10, 48, 49, 56, 72]) {
    const layout = layoutWorld(field(n), VENUES);
    // The elbow sits past the start of the last wallet column (a two-column board has always
    // turned 2px inside the chips' right edge, which draws nothing visible).
    const lastColumnLeft = Math.max(...[...layout.agents.values()].map((b) => b.x));
    const venuesLeft = Math.min(...[...layout.venues.values()].map((b) => b.x));
    const venuesRight = Math.max(...[...layout.venues.values()].map((b) => b.x + b.w));
    assert.ok(lastColumnLeft < layout.agentMidX, `${n}: agent wire elbow before the last wallet column`);
    assert.ok(layout.agentMidX < layout.chain.x, `${n}: agent wire elbow inside the chain`);
    assert.ok(layout.chain.x + layout.chain.w < layout.venueMidX, `${n}: venue elbow inside the chain`);
    assert.ok(layout.venueMidX < venuesLeft, `${n}: venue elbow inside the venues`);
    assert.ok(layout.contractsX >= layout.chain.x + layout.chain.w, `${n}: contracts heading over the chain`);
    assert.ok(venuesRight <= layout.width, `${n}: venues run off the board`);
  }
});

test("a two-column field keeps the board it had", () => {
  const layout = layoutWorld(field(48), VENUES);
  assert.equal(layout.width, 1450);
  assert.equal(layout.chain.x, 534);
  assert.equal(layout.agentMidX, 500);
  assert.equal(layout.venueMidX, 1014);
});

test("the same wallet is placed once, and every wallet is placed", () => {
  const layout = layoutWorld(field(56), VENUES);
  assert.equal(layout.agents.size, 56);
  const spots = new Set([...layout.agents.values()].map((b) => `${b.x},${b.y}`));
  assert.equal(spots.size, 56);
});
