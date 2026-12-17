import { useDeferredValue, useMemo, useRef, useState } from "react";
import {
  CortexMap, DEFAULT_THEME,
  type ClusterDef, type CortexMapHandle, type CortexMapNode, type CortexMapTheme,
} from "@stovbuilds/cortex-map";
import { CLUSTERS, makeSampleData } from "./sampleData";
import { Controls } from "./Controls";

// Embed switches, for pages that frame the demo (e.g. adaptprogressevolve.com's
// Observatory): ?labels=0 drops the cluster-label sprites, which stack into an
// unreadable pile on a phone; ?embed=1 hides the controls panel and tagline.
const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
const EMBED = params.get("embed") === "1";
const NO_LABELS = params.get("labels") === "0";
// Quieter bloom than the library default so the glow marks emissive data (links, ignited nodes), not the whole scene.
const startTheme = (): CortexMapTheme => ({ ...DEFAULT_THEME, bloom: [0.3, 0.4, 0.88], ...(NO_LABELS ? { clusterLabels: false } : {}) });

export default function App() {
  const { nodes, edges } = useMemo(() => makeSampleData(), []);
  const mapRef = useRef<CortexMapHandle>(null);
  const [selected, setSelected] = useState<CortexMapNode | null>(null);

  // Live theming state. The controls write here; the map reads a DEFERRED copy
  // so dragging a slider stays smooth — React coalesces the rapid updates and
  // only rebuilds the (expensive) scene once the input settles, instead of on
  // every intermediate value.
  const [theme, setTheme] = useState<CortexMapTheme>(startTheme);
  const [clusters, setClusters] = useState<ClusterDef[]>(() => CLUSTERS.map((c) => ({ ...c })));
  const [projection, setProjection] = useState<"table" | "globe">("table");
  const deferredTheme = useDeferredValue(theme);
  const deferredClusters = useDeferredValue(clusters);

  const patchTheme = (patch: Partial<CortexMapTheme>) => setTheme((t) => ({ ...t, ...patch }));
  const patchCluster = (name: string, patch: Partial<ClusterDef>) =>
    setClusters((cs) => cs.map((c) => (c.name === name ? { ...c, ...patch } : c)));
  const reset = () => {
    setTheme(startTheme());
    setClusters(CLUSTERS.map((c) => ({ ...c })));
  };

  // "live brain" simulation — flash a random node every few seconds so the
  // map ripples and storms like it does over a real event stream.
  const [live, setLive] = useState(false);
  const liveTimer = useRef<number | null>(null);
  const toggleLive = () => {
    if (liveTimer.current) {
      window.clearInterval(liveTimer.current);
      liveTimer.current = null;
      setLive(false);
      return;
    }
    liveTimer.current = window.setInterval(() => {
      const n = nodes[Math.floor(Math.random() * nodes.length)];
      if (Math.random() < 0.2) mapRef.current?.ignite(n.id);
      else mapRef.current?.flash(n.id);
    }, 2600);
    setLive(true);
  };

  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", background: theme.background }}>
      <header
        style={{
          display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", zIndex: 10,
          borderBottom: "1px solid rgba(120,165,210,0.14)", color: "rgba(226,236,250,0.92)",
          fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 13,
        }}
      >
        <strong style={{ letterSpacing: "0.18em", fontSize: 12 }}>CORTEX-MAP</strong>
        {!EMBED && <span style={{ opacity: 0.6 }}>demo — a fictional game studio's second brain</span>}
        <span style={{ flex: 1 }} />
        <button
          onClick={toggleLive}
          style={{
            font: "inherit", color: "inherit", cursor: "pointer", borderRadius: 999,
            border: "1px solid rgba(120,165,210,0.3)", background: live ? "rgba(90,214,160,0.15)" : "transparent",
            padding: "4px 14px",
          }}
        >
          {live ? "Stop the stream" : "Simulate a live brain"}
        </button>
        <a
          href="https://github.com/StovBuilds/cortex-map"
          style={{ color: "#8fc7ff", textDecoration: "none" }}
        >
          GitHub
        </a>
        {!EMBED && (
          <a href="/privacy" style={{ color: "#8fc7ff", textDecoration: "none", opacity: 0.7 }}>
            Privacy
          </a>
        )}
      </header>
      <main style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <CortexMap
          ref={mapRef}
          nodes={nodes}
          edges={edges}
          clusters={deferredClusters}
          theme={deferredTheme}
          projection={projection}
          onNodeSelect={setSelected}
        />
        {!EMBED && <Controls
          theme={theme}
          onTheme={patchTheme}
          clusters={clusters}
          baseClusters={CLUSTERS}
          onCluster={patchCluster}
          projection={projection}
          onProjection={setProjection}
          onReset={reset}
        />}
      </main>
      {selected && (
        <footer
          style={{
            position: "absolute", bottom: 8, left: "50%", transform: "translateX(-50%)", zIndex: 10,
            color: "rgba(148,168,198,0.9)", fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 11,
          }}
        >
          selected via onNodeSelect: <strong>{selected.label}</strong>
        </footer>
      )}
    </div>
  );
}
