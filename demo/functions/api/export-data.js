// GET /api/export-data?action=analytics|summary&days=N[&from=ISO&to=ISO]
// Read side of cortex-map's own analytics, for the studio dashboard. Needs the
// x-api-key header to match the EXPORT_API_KEY secret. Returns
// { ok, site, action, analytics } in the shared site_analytics_summary shape.
const SITE = "cortexmap";
const AI = [
  ["ChatGPT", /chatgpt\.com|chat\.openai\.com|openai/],
  ["Perplexity", /perplexity/],
  ["Claude", /claude\.ai|anthropic/],
  ["Gemini", /gemini\.google|bard\.google/],
  ["Copilot", /copilot\.microsoft|bing\.com\/chat|copilot/],
  ["DeepSeek", /deepseek/],
  ["Grok", /grok|x\.ai/],
  ["Meta AI", /meta\.ai/],
  ["Mistral", /mistral|chat\.mistral/],
  ["You.com", /you\.com/],
];

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function sameKey(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function assistant(referrer, utm) {
  const s = `${referrer || ""} ${utm || ""}`.toLowerCase();
  for (const [name, re] of AI) if (re.test(s)) return name;
  return null;
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return json({ ok: false, error: "method" }, 405);
  if (!sameKey(request.headers.get("x-api-key"), env.EXPORT_API_KEY)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!env.SITE_EVENTS) return json({ ok: false, error: "unavailable" }, 503);

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "analytics";
  if (action !== "analytics" && action !== "summary") return json({ ok: false, error: "unknown action" }, 400);

  const days = Math.max(1, Math.min(365, Number(url.searchParams.get("days")) || 30));
  const fromQ = Date.parse(url.searchParams.get("from") || "");
  const toQ = Date.parse(url.searchParams.get("to") || "");
  const ranged = Number.isFinite(fromQ) && Number.isFinite(toQ) && toQ > fromQ;
  const to = ranged ? new Date(toQ) : new Date();
  const from = ranged ? new Date(fromQ) : new Date(to.getTime() - days * 86_400_000);
  const f = from.toISOString();
  const t = to.toISOString();
  const db = env.SITE_EVENTS;
  const all = (sql, ...binds) => db.prepare(sql).bind(f, t, ...binds).all().then((r) => r.results || []);
  const W = "ts >= ?1 AND ts < ?2";
  const PV = `${W} AND type = 'pageview'`;

  const [totals, engaged, daily, paths, refs, utms, devices, countries, events, ai, long] = await Promise.all([
    all(`SELECT SUM(type = 'pageview') AS pageviews, COUNT(DISTINCT CASE WHEN type = 'pageview' THEN session_id END) AS sessions, COUNT(*) AS events FROM site_events WHERE ${W}`),
    // Engaged: two or more pages, 10+ seconds on a page, or any click we count.
    all(`SELECT COUNT(*) AS n FROM (SELECT session_id FROM site_events WHERE ${W} GROUP BY session_id
         HAVING SUM(type = 'pageview') >= 2 OR MAX(CASE WHEN type = 'page_leave' THEN json_extract(props, '$.engaged_ms') ELSE 0 END) >= 10000
            OR SUM(type IN ('cta_click', 'outbound_click')) > 0)`),
    all(`SELECT substr(ts, 1, 10) AS date, COUNT(*) AS pageviews, COUNT(DISTINCT session_id) AS sessions FROM site_events WHERE ${PV} GROUP BY 1 ORDER BY 1`),
    all(`SELECT path, COUNT(*) AS pageviews, COUNT(DISTINCT session_id) AS sessions FROM site_events WHERE ${PV} GROUP BY path ORDER BY pageviews DESC, path LIMIT 25`),
    all(`SELECT referrer, COUNT(*) AS pageviews FROM site_events WHERE ${PV} AND referrer IS NOT NULL GROUP BY referrer ORDER BY pageviews DESC LIMIT 25`),
    all(`SELECT utm_source AS source, COUNT(*) AS pageviews FROM site_events WHERE ${PV} AND utm_source IS NOT NULL GROUP BY 1 ORDER BY pageviews DESC LIMIT 25`),
    all(`SELECT device, COUNT(*) AS pageviews FROM site_events WHERE ${PV} AND device IS NOT NULL GROUP BY device ORDER BY pageviews DESC`),
    all(`SELECT country, COUNT(*) AS pageviews FROM site_events WHERE ${PV} AND country IS NOT NULL GROUP BY country ORDER BY pageviews DESC LIMIT 25`),
    all(`SELECT type, COUNT(*) AS count FROM site_events WHERE ${W} GROUP BY type ORDER BY count DESC`),
    all(`SELECT ts, path, referrer, utm_source FROM site_events WHERE ${PV} AND (referrer IS NOT NULL OR utm_source IS NOT NULL) ORDER BY ts DESC LIMIT 500`),
    // Each page with how many sessions read to the end. Two grouped sets
    // joined on path, never a sub-query per path (that re-scans every scroll).
    all(`WITH pv AS (SELECT path, COUNT(*) AS pageviews, COUNT(DISTINCT session_id) AS sessions FROM site_events WHERE ${PV} GROUP BY path),
              rc AS (SELECT path, COUNT(DISTINCT session_id) AS read_completes FROM site_events WHERE ${W} AND type = 'scroll' AND json_extract(props, '$.depth') >= 100 GROUP BY path)
         SELECT pv.path, pv.pageviews, pv.sessions, COALESCE(rc.read_completes, 0) AS read_completes FROM pv LEFT JOIN rc ON rc.path = pv.path ORDER BY pv.pageviews DESC, pv.path LIMIT 100`),
  ]);

  const hourly =
    ranged && to - from <= 7 * 86_400_000
      ? await all(`SELECT substr(ts, 1, 13) || ':00:00Z' AS hour, COUNT(*) AS pageviews, COUNT(DISTINCT session_id) AS sessions FROM site_events WHERE ${PV} GROUP BY 1 ORDER BY 1`)
      : undefined;

  const tot = totals[0] || {};
  const analytics = {
    days: ranged ? Math.max(1, Math.round((to - from) / 86_400_000)) : days,
    generated_at: new Date().toISOString(),
    totals: { pageviews: tot.pageviews || 0, sessions: tot.sessions || 0, events: tot.events || 0, engaged_sessions: engaged[0]?.n || 0 },
    daily,
    top_paths: paths,
    top_referrers: refs,
    utm_sources: utms,
    devices,
    countries,
    event_counts: events,
    ai_referrals: ai
      .map((r) => ({ assistant: assistant(r.referrer, r.utm_source), ts: r.ts, path: r.path, referrer: r.referrer, utm_source: r.utm_source }))
      .filter((r) => r.assistant),
    // the demo has no blog, so blog_posts stays empty; read-to-the-end per page
    // goes in pages_read (extra keys are ignored by the dashboard).
    blog_posts: [],
    pages_read: long,
  };
  if (ranged) analytics.range = { from: f, to: t };
  if (hourly) analytics.hourly = hourly;
  return json({ ok: true, site: SITE, action, analytics });
}
