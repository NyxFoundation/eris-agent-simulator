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

test("the workers.dev origin requires the relay secret and strips it before asset lookup", async () => {
  const url = "https://ascon-dashboard-archive.nyx-foundation.workers.dev/";
  const binding = { ...env, RELAY_KEY: "example", ASSETS: { fetch(req) {
    assert.equal(req.headers.has("X-Archive-Relay"), false);
    return new Response("app");
  } } };
  assert.equal((await worker.fetch(new Request(url), binding)).status, 404);
  const req = new Request(url, { headers: { "X-Archive-Relay": "example" } });
  assert.equal((await worker.fetch(req, env)).status, 404);
  assert.equal(await (await worker.fetch(req, binding)).text(), "app");
});

test("the relay keeps sponsor requests on the origin and strips credentials from public requests", async (t) => {
  const relay = (await import("./relay.mjs")).default;
  const base = "https://ascon-dash.nyx.foundation";
  const headers = { Authorization: "Bearer example", Cookie: "example=yes", "X-Archive-Relay": "client" };
  const sponsor = new Request(base + "/sponsor/", { headers });
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("OK"));
  await relay.fetch(sponsor, { RELAY_KEY: "relay" });
  assert.equal(mock.mock.calls[0].arguments[0], sponsor);
  const path = "/runs/a%2Fb/tail/events.jsonl?offset=0&limit=131072";
  await relay.fetch(new Request(base + path, { headers }), { RELAY_KEY: "relay" });
  const [target, init] = mock.mock.calls[1].arguments;
  assert.equal(target, "https://ascon-dashboard-archive.nyx-foundation.workers.dev" + path);
  assert.equal(init.headers.get("X-Archive-Relay"), "relay");
  assert.equal(init.headers.has("Cookie"), false);
  assert.equal(init.headers.has("Authorization"), false);
  assert.equal(init.redirect, "manual");
});
