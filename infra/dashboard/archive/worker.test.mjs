import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import worker from "./worker.mjs";

const body = '["public"]';
const keys = {
  "mode.json": "mode",
  "index.json": "index",
  "a%2Fb/summary.json": "summary",
  "a%2Fb/tail/events.jsonl?offset=0&limit=131072": "head",
  "absent.csv": "absent",
};
const env = {
  SNAPSHOT: "snapshot",
  ARCHIVE: {
    async get(key) {
      if (key === "v1/snapshot") return Response.json(keys);
      if (key === "v1/absent") return null;
      assert.ok(["v1/summary", "v1/head", "v1/index"].includes(key));
      return new Response(gzipSync(body));
    },
  },
  ASSETS: { fetch: () => new Response("app") },
};
function request(path, init) {
  return worker.fetch(new Request("https://example.org" + path, init), env);
}
test("SPA links go to assets, reserved paths never do", async () => {
  assert.equal(await (await request("/markets")).text(), "app");
  for (const path of [
    "/runs", "/runs/agents/index.json", "/runs/constructor", "/runs/secret",
    "/sponsor/", "/blockscout/api/v2/stats", "/api/", "/runs/a%2Fb/tail/events.jsonl?offset=1",
  ]) assert.equal((await request(path)).status, 404, path);
  assert.equal((await request("/runs/index.json", { method: "POST" })).status, 405);
});
test("nested run IDs and the archived 128 KiB tail request", async () => {
  for (const path of ["summary.json", "tail/events.jsonl?limit=131072&offset=0"]) {
    const res = await request("/runs/a%2fb/" + path);
    assert.equal(await res.text(), body);
  }
});
test("compressed responses, revalidation and HEAD", async () => {
  const path = "/runs/index.json";
  const res = await request(path, { headers: { "Accept-Encoding": "br, gzip" } });
  assert.equal(res.headers.get("Content-Encoding"), "gzip");
  assert.equal(gunzipSync(await res.arrayBuffer()).toString(), body);
  const headers = { "If-None-Match": res.headers.get("ETag") };
  assert.equal((await request(path, { headers })).status, 304);
  assert.equal((await request(path, { method: "HEAD" })).body, null);
  assert.equal(await (await request(path, { headers: { "Accept-Encoding": "gzip;q=0" } })).text(), body);
});
test("missing R2 data fails closed", async () => {
  assert.equal((await request("/runs/absent.csv")).status, 503);
  const bad = { ...env, SNAPSHOT: "missing", ARCHIVE: { get: async () => null } };
  assert.equal((await worker.fetch(new Request("https://example.org/runs/index.json"), bad)).status, 503);
});
