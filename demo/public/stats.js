// cortex-map's own anonymous page analytics. Sends page views, how far a page
// was scrolled, clicks on buy/contact and outside links, and time on page to
// /api/track on this same site. No cookies. The session id is random, lives in
// sessionStorage (this tab only) and is forgotten when the tab closes. Nothing
// typed into the page is ever sent. Off when the browser sends Global Privacy
// Control or Do Not Track, or after "Turn off" on the privacy page.
(function () {
  var KEY = "cm_stats_off";
  var off = function () {
    try {
      if (navigator.globalPrivacyControl || navigator.doNotTrack === "1" || window.doNotTrack === "1") return true;
      return localStorage.getItem(KEY) === "1";
    } catch (e) {
      return false;
    }
  };

  // The opt-out switch on /privacy works whether or not tracking is on.
  function wireSwitch() {
    var btn = document.querySelector("[data-analytics-optout]");
    if (!btn) return;
    var label = function () {
      var isOff = off();
      btn.textContent = isOff ? "Turn on anonymous statistics" : "Turn off anonymous statistics";
      var note = document.querySelector("[data-analytics-state]");
      if (note) note.textContent = isOff ? "Statistics are off in this browser." : "Statistics are on in this browser.";
    };
    btn.addEventListener("click", function () {
      try {
        if (localStorage.getItem(KEY) === "1") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, "1");
      } catch (e) {}
      label();
    });
    label();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wireSwitch);
  else wireSwitch();

  if (off()) return;

  var sid;
  try {
    sid = sessionStorage.getItem("cm_sid");
    if (!sid) {
      sid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + "-" + Date.now()).replace(/[^A-Za-z0-9-]/g, "");
      sessionStorage.setItem("cm_sid", sid);
    }
  } catch (e) {
    sid = String(Math.random()).slice(2);
  }

  var params = new URLSearchParams(location.search);
  var ref = "";
  try {
    // Only the first page of a visit carries the referring site, and only its host.
    if (document.referrer && !sessionStorage.getItem("cm_ref_done")) {
      var r = new URL(document.referrer);
      if (r.host !== location.host) ref = r.host;
    }
    sessionStorage.setItem("cm_ref_done", "1");
  } catch (e) {}
  var w = window.innerWidth || 1024;
  var context = {
    referrer: ref || null,
    utm_source: params.get("utm_source"),
    utm_medium: params.get("utm_medium"),
    utm_campaign: params.get("utm_campaign"),
    device: w < 700 ? "mobile" : w < 1100 ? "tablet" : "desktop",
  };
  var path = location.pathname;
  var queue = [];
  var timer = null;

  function flush(beacon) {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!queue.length) return;
    var body = JSON.stringify({ session_id: sid, context: context, events: queue.splice(0, 20) });
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }));
    } else {
      fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body: body, keepalive: true }).catch(function () {});
    }
  }
  function send(type, props, now) {
    queue.push({ type: type, path: path, props: props || null });
    if (now) flush(true);
    else if (!timer) timer = setTimeout(flush, 2500);
  }

  send("pageview");

  var marks = [25, 50, 75, 100];
  var reached = 0;
  window.addEventListener("scroll", function () {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var pct = max <= 0 ? 100 : Math.round((window.scrollY / max) * 100);
    while (reached < marks.length && pct >= marks[reached]) send("scroll", { depth: marks[reached++] });
  }, { passive: true });

  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    var url;
    try { url = new URL(href, location.href); } catch (e) { return; }
    var label = (a.textContent || "").trim().slice(0, 60);
    if (url.protocol === "mailto:" || /stripe\.com$/.test(url.hostname) || a.hasAttribute("data-cta")) {
      send("cta_click", { target: url.protocol === "mailto:" ? "email" : url.hostname, label: label }, true);
    } else if (url.host !== location.host && /^https?:$/.test(url.protocol)) {
      send("outbound_click", { target: url.hostname }, true);
    }
  });

  var shown = Date.now();
  var visible = 0;
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      visible += Date.now() - shown;
      send("page_leave", { engaged_ms: visible }, true);
    } else {
      shown = Date.now();
    }
  });
})();
