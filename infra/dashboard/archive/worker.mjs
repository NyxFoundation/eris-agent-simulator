// Only paths in the immutable public export have an object mapping. No origin fallback.
let cached;
async function manifest(env) {
  if (cached?.id === env.SNAPSHOT) return cached.files;
  const data = await env.ARCHIVE.get("v1/" + env.SNAPSHOT);
  if (!data) return null;
  const files = await data.json();
  if (!files["index.json"] || !files["mode.json"]) return null;
  cached = { id: env.SNAPSHOT, files };
  return files;
}

function missing(status = 404) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env) {
    if (!["GET", "HEAD"].includes(request.method)) return missing(405);
    const url = new URL(request.url);
    // While the zone is in a different account, only the production relay
    // may reach this origin. Direct custom domains need no relay after cutover.
    if (url.hostname.endsWith(".workers.dev")) {
      const key = request.headers.get("X-Archive-Relay");
      if (!env.RELAY_KEY || key !== env.RELAY_KEY) return missing();
      request = new Request(request);
      request.headers.delete("X-Archive-Relay");
    }
    const path = url.pathname;
    if (/^\/(sponsor|blockscout|api)(\/|$)/.test(path)) return missing();
    if (path === "/healthz") {
      const ok = !!(await manifest(env));
      return Response.json({ ok, archive: true, snapshot: env.SNAPSHOT }, { status: ok ? 200 : 503 });
    }
    if (!path.startsWith("/runs/")) {
      if (path === "/runs") return missing();
      return env.ASSETS.fetch(request);
    }
    const files = await manifest(env);
    if (!files) return missing(503);
    let key = path.slice(6).replaceAll("%2f", "%2F");
    if (key.endsWith("/tail/events.jsonl")) {
      if (url.searchParams.get("offset") !== "0" || url.searchParams.get("limit") !== "131072") return missing();
      key += "?offset=0&limit=131072";
    }
    if (!Object.hasOwn(files, key)) return missing();
    const hash = files[key];
    const headers = new Headers({
      "Content-Type": key.endsWith(".json") ? "application/json" : "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=3600",
      "ETag": 'W/"' + hash + '"',
      "Vary": "Accept-Encoding",
    });
    if (request.headers.get("If-None-Match") === headers.get("ETag"))
      return new Response(null, { status: 304, headers });
    const gzip = /(?:^|,)\s*gzip\s*(?:,|$)/i.test(request.headers.get("Accept-Encoding") || "");
    if (gzip) headers.set("Content-Encoding", "gzip");
    if (request.method === "HEAD") return new Response(null, { headers });
    const object = await env.ARCHIVE.get("v1/" + hash);
    if (!object) return missing(503);
    // Some CSV files exceed the isolate memory limit. Never buffer the response.
    if (gzip) return new Response(object.body, { headers, encodeBody: "manual" });
    return new Response(object.body.pipeThrough(new DecompressionStream("gzip")), { headers });
  },
};
