-- First-party, anonymous site analytics for cortex-map.pages.dev (D1 binding SITE_EVENTS).
-- No IP address, no user agent and nothing a visitor types is ever stored.
CREATE TABLE IF NOT EXISTS site_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,              -- ISO 8601, set by the server
  type TEXT NOT NULL,            -- pageview | scroll | cta_click | outbound_click | page_leave
  path TEXT NOT NULL,
  session_id TEXT NOT NULL,      -- random per browser tab (sessionStorage), not a person
  referrer TEXT,                 -- external referrer host on the first page of a visit only
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  device TEXT,                   -- mobile | tablet | desktop
  country TEXT,                  -- from Cloudflare, two letters
  props TEXT                     -- small JSON object, allow-listed keys only
);
CREATE INDEX IF NOT EXISTS site_events_ts ON site_events (ts);
CREATE INDEX IF NOT EXISTS site_events_type_ts ON site_events (type, ts);
CREATE INDEX IF NOT EXISTS site_events_path ON site_events (path);
