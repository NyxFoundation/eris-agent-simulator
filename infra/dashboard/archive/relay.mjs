// Scoped to ascon-dash.nyx.foundation/* on the current zone owner.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "ascon-dash.nyx.foundation") return new Response(null, { status: 404 });
    if (url.pathname === "/sponsor" || url.pathname.startsWith("/sponsor/")) {
      return fetch(request);
    }
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
    if (!env.RELAY_KEY) return new Response(null, { status: 503 });
    // Never forward browser credentials or follow redirects with the relay secret.
    const headers = new Headers({ "X-Archive-Relay": env.RELAY_KEY });
    for (const name of ["Accept", "Accept-Encoding", "If-None-Match", "If-Modified-Since", "Sec-Fetch-Mode"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const origin = "https://ascon-dashboard-archive.nyx-foundation.workers.dev";
    const upstream = await fetch(origin + url.pathname + url.search, {
      method: request.method, headers, redirect: "manual",
    });
    if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.has("location")) {
      const location = new URL(upstream.headers.get("location"), origin);
      if (location.origin !== origin) return new Response(null, { status: 502 });
      return Response.redirect(url.origin + location.pathname + location.search, upstream.status);
    }
    return upstream;
  },
};
