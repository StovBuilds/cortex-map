// POST /api/track: the collector for cortex-map's own anonymous page analytics.
// The browser script (public/stats.js) sends small batches of events here.
// Stored per event: time, type, path, a random per-tab session id, the
// referring site on a visit's first page, utm tags, a device bucket, the
// country Cloudflare reports and a few allow-listed numbers. Never stored:
// IP address, user agent, or anything typed into the page.
const TYPES = new Set(["pageview", "scroll", "cta_click", "outbound_click", "page_leave"]);
const PROP_KEYS = new Set(["depth", "engaged_ms", "target", "label"]);
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|preview|fetch|curl|wget|python|node-fetch|axios|go-http|java\/|httpclient|playwright|puppeteer|phantom|scrapy|monitor|uptime/i;
// Our own servers: their visits are tests, not traffic.
const OWN_IPS = ["65.21.52.116", "2a01:4f9:c014:41c3"];
const MAX_EVENTS = 20;
const MAX_BYTES = 16 * 1024;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const clip = (v, n) => (typeof v === "string" && v ? v.slice(0, n) : null);

function cleanPath(p) {
  if (typeof p !== "string" || !p.startsWith("/")) return null;
  return p.split(/[?#]/)[0].slice(0, 200);
}

function cleanProps(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(p)) {
    if (!PROP_KEYS.has(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.max(0, Math.min(Math.round(v), 86_400_000));
    else if (typeof v === "string") out[k] = v.slice(0, 120);
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

export async function onRequest({ request, env }) {
  if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
  // Same-origin only: the page's own origin, whatever host it is served on
  // (cortex-map.pages.dev, a preview, or a local dev server).
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin) return json({ ok: false, error: "origin" }, 403);
  if (!env.SITE_EVENTS) return json({ ok: false, error: "unavailable" }, 503);

  const ua = request.headers.get("user-agent") || "";
  const ip = request.headers.get("cf-connecting-ip") || "";
  if (!ua || BOT_UA.test(ua) || OWN_IPS.some((own) => ip.startsWith(own))) return json({ ok: true, stored: 0 });

  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json({ ok: false, error: "too large" }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "bad json" }, 400);
  }
  const session = clip(body?.session_id, 64);
  const events = Array.isArray(body?.events) ? body.events.slice(0, MAX_EVENTS) : [];
  if (!session || !/^[A-Za-z0-9-]+$/.test(session)) return json({ ok: false, error: "bad session" }, 400);

  const ctx = body.context || {};
  const device = ["mobile", "tablet", "desktop"].includes(ctx.device) ? ctx.device : null;
  const country = clip(request.cf?.country, 2);
  const now = new Date().toISOString();
  const stmt = env.SITE_EVENTS.prepare(
    "INSERT INTO site_events (ts, type, path, session_id, referrer, utm_source, utm_medium, utm_campaign, device, country, props) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
  );
  const rows = [];
  for (const e of events) {
    const path = cleanPath(e?.path);
    if (!path || !TYPES.has(e?.type)) continue;
    rows.push(
      stmt.bind(
        now,
        e.type,
        path,
        session,
        clip(ctx.referrer, 120),
        clip(ctx.utm_source, 80),
        clip(ctx.utm_medium, 80),
        clip(ctx.utm_campaign, 80),
        device,
        country,
        cleanProps(e.props),
      ),
    );
  }
  if (rows.length) await env.SITE_EVENTS.batch(rows);
  return json({ ok: true, stored: rows.length });
}
