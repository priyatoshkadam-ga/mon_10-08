"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type Site = { id: string; domain: string; api_key: string; status: string; gtm_container_id: string | null; ga4_measurement_id: string | null; last_seen_at: string | null };
type Finding = { id: string; finding_type: string; domain: string | null; page_path: string | null; severity: string; created_at: string };
type HealthRow = {
  vendor: string;
  event_name: string;
  fire_count: number;
  success_count: number;
  success_rate: number;
  last_seen: string;
  health: "good" | "warn" | "bad";
};
type Consent = { granted: number; denied: number; unknown: number };
type Vitals = { lcp_p75: number | null; cls_p75: string | null; inp_p75: number | null; sample_count: number };
type ScriptTiming = { vendor: string; avg_ms: number; p75_ms: number; sample_count: number };
type UtmRow = { source: string; medium: string | null; campaign: string | null; sessions: number };
type LiveEvent = {
  id: number;
  vendor: string;
  event_name: string;
  status: "ok" | "fail" | "warn";
  page_path: string | null;
  failure_reason: string | null;
  created_at: string;
};

const VENDOR_LABELS: Record<string, { label: string; short: string }> = {
  ga4: { label: "GA4", short: "G4" },
  google_ads: { label: "Google Ads", short: "Ad" },
  meta: { label: "Meta", short: "Me" },
  tiktok: { label: "TikTok", short: "Tt" },
  linkedin: { label: "LinkedIn", short: "Li" },
  pinterest: { label: "Pinterest", short: "Pi" },
  snapchat: { label: "Snapchat", short: "Sc" },
  bing: { label: "Bing", short: "Bi" },
  reddit: { label: "Reddit", short: "Rd" },
  hubspot: { label: "HubSpot", short: "Hs" },
  clarity: { label: "Clarity", short: "Cl" },
  gtm: { label: "GTM", short: "Tm" },
  ga4fix: { label: "GA4FIX", short: "Gx" }
};

function vendorLabel(vendor: string) {
  if (vendor.indexOf("unknown:") === 0) return { label: vendor.slice(8), short: "?" };
  return VENDOR_LABELS[vendor] || { label: vendor, short: vendor.slice(0, 2).toUpperCase() };
}

export default function SiteDetailPage({ params }: { params: { siteId: string } }) {
  const router = useRouter();
  const [site, setSite] = useState<Site | null>(null);
  const [allowlist, setAllowlist] = useState("");
  const [findings, setFindings] = useState<Finding[]>([]);
  const [health, setHealth] = useState<HealthRow[]>([]);
  const [consent, setConsent] = useState<Consent>({ granted: 0, denied: 0, unknown: 0 });
  const [vitals, setVitals] = useState<Vitals>({ lcp_p75: null, cls_p75: null, inp_p75: null, sample_count: 0 });
  const [scriptTimings, setScriptTimings] = useState<ScriptTiming[]>([]);
  const [dau, setDau] = useState(0);
  const [topUtm, setTopUtm] = useState<UtmRow[]>([]);
  const [activeTab, setActiveTab] = useState<string>("all");
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);

  async function load() {
    const res = await fetch(`/api/sites/${params.siteId}`);
    const json = await res.json();
    setSite(json.site);
    setAllowlist((json.allowlist ?? []).map((a: any) => a.domain).join("\n"));
    setFindings(json.findings ?? []);

    const healthRes = await fetch(`/api/sites/${params.siteId}/health`);
    const healthJson = await healthRes.json();
    setHealth(healthJson.health ?? []);
    setConsent(healthJson.consent ?? { granted: 0, denied: 0, unknown: 0 });
    setVitals(healthJson.vitals ?? { lcp_p75: null, cls_p75: null, inp_p75: null, sample_count: 0 });
    setScriptTimings(healthJson.scriptTimings ?? []);
    setDau(healthJson.dau ?? 0);
    setTopUtm(healthJson.topUtm ?? []);
  }

  useEffect(() => {
    load();
    const interval = setInterval(load, 15000);
    return () => clearInterval(interval);
  }, [params.siteId]);

  // Live feed scoped to this site only, via the site_id filter the stream already supports
  useEffect(() => {
    const es = new EventSource(`/api/stream?site_id=${params.siteId}`);
    es.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      if (data.kind === "tag_event") setLiveEvents((prev) => [data.payload, ...prev].slice(0, 100));
    };
    return () => es.close();
  }, [params.siteId]);

  // Every vendor seen, from both the 24h health rollup and the live feed,
  // so a tab appears the moment a new vendor is spotted, not just after
  // the next 15-second health refresh.
  const vendors = useMemo(() => {
    const set = new Set<string>();
    health.forEach((h) => set.add(h.vendor));
    liveEvents.forEach((e) => set.add(e.vendor));
    return Array.from(set).sort();
  }, [health, liveEvents]);

  const filteredHealth = activeTab === "all" ? health : health.filter((h) => h.vendor === activeTab);
  const filteredLive = activeTab === "all" ? liveEvents : liveEvents.filter((e) => e.vendor === activeTab);
  const showConsentPanel = activeTab === "all" || activeTab === "ga4" || activeTab === "google_ads";

  async function saveAllowlist() {
    const domains = allowlist.split("\n").map((d) => d.trim()).filter(Boolean);
    await fetch(`/api/sites/${params.siteId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allowlist: domains })
    });
  }

  async function toggleStatus() {
    if (!site) return;
    const next = site.status === "active" ? "paused" : "active";
    await fetch(`/api/sites/${params.siteId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: next })
    });
    load();
  }

  async function deleteSite() {
    if (!confirm("Delete this site and all its data? This can't be undone.")) return;
    await fetch(`/api/sites/${params.siteId}`, { method: "DELETE" });
    router.push("/");
  }

  if (!site) return <p className="subtitle">Loading…</p>;

  var appUrl = typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL ?? "");
  const snippet = `<script src="${appUrl}/monitor.js?apiKey=${site.api_key}${site.gtm_container_id ? `&gtmContainerId=${site.gtm_container_id}` : ""}" async></script>`;

  const consentTotal = consent.granted + consent.denied + consent.unknown;

  return (
    <div>
      <h1>{site.domain}</h1>
      <p className="subtitle">Status: {site.status}</p>
      {(() => {
        const lastSeen = site.last_seen_at ? new Date(site.last_seen_at) : null;
        const hoursAgo = lastSeen ? (Date.now() - lastSeen.getTime()) / 3600000 : null;
        const detected = hoursAgo !== null && hoursAgo < 24;
        return (
          <p className="subtitle" style={{ marginTop: -20 }}>
            <span className={`status-dot ${detected ? "ok" : "critical"}`} />
            {lastSeen ? (detected ? `Script detected — last seen ${lastSeen.toLocaleString()}` : `Not receiving data — last seen ${lastSeen.toLocaleString()}`) : "Script never detected — no data received yet"}
          </p>
        );
      })()}

      <div className="tabs">
        <button className={`tab ${activeTab === "all" ? "active" : ""}`} onClick={() => setActiveTab("all")}>
          All trackers
        </button>
        {vendors.map((v) => {
          const { label, short } = vendorLabel(v);
          return (
            <button key={v} className={`tab ${activeTab === v ? "active" : ""}`} onClick={() => setActiveTab(v)}>
              <span className="tab-chip">{short}</span> {label}
            </button>
          );
        })}
      </div>

      <div className="panel">
        <h2>Tag health — last 24 hours</h2>
        <p className="subtitle">Green ≥95% success, yellow 80–95%, red &lt;80%.</p>
        <table>
          <thead>
            <tr><th>Vendor</th><th>Event</th><th>Fires</th><th>Success rate</th><th>Last seen</th></tr>
          </thead>
          <tbody>
            {filteredHealth.map((h) => (
              <tr key={`${h.vendor}-${h.event_name}`}>
                <td>{vendorLabel(h.vendor).label}</td>
                <td>{h.event_name}</td>
                <td className="subtitle" style={{ fontFamily: "var(--mono)" }}>{h.fire_count}</td>
                <td>
                  <span className={`rate-bar`}>
                    <span className={`rate-bar-fill ${h.health}`} style={{ width: `${Math.round(h.success_rate * 100)}%` }} />
                  </span>
                  <span className={`badge ${h.health}`}>{Math.round(h.success_rate * 100)}%</span>
                </td>
                <td className="subtitle">{new Date(h.last_seen).toLocaleTimeString()}</td>
              </tr>
            ))}
            {filteredHealth.length === 0 && <tr><td colSpan={5} className="subtitle">No events for this tracker in the last 24 hours yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h2>Live feed{activeTab !== "all" ? ` — ${vendorLabel(activeTab).label}` : ""}</h2>
        <div className="log">
          {filteredLive.length === 0 && <div className="log-row log-time">waiting for events…</div>}
          {filteredLive.slice(0, 30).map((e) => (
            <div className="log-row" key={e.id}>
              <span className="log-time">{new Date(e.created_at).toLocaleTimeString()}</span>
              <span className={`log-tag ${e.status === "ok" ? "ok" : e.status === "warn" ? "warn" : "fail"}`}>{e.status}</span>
              <span>{vendorLabel(e.vendor).label}</span>
              <span>{e.event_name}</span>
              <span className="log-time">{e.page_path ?? ""}</span>
              {e.failure_reason && <span className="log-tag fail">{e.failure_reason}</span>}
            </div>
          ))}
        </div>
      </div>

      {activeTab === "all" && (
        <div className="panel">
          <h2>Web Vitals — last 24 hours</h2>
          <p className="subtitle">
            Page-level only — not yet attributed to a specific tag or script. A real "which tag is slowing
            you down" view needs resource-timing correlation, which isn&apos;t built yet.
          </p>
          {vitals.sample_count > 0 ? (
            <div className="grid grid-3">
              <div>
                <div className="stat-label">LCP (p75)</div>
                <div className="stat-value">{vitals.lcp_p75}ms</div>
              </div>
              <div>
                <div className="stat-label">CLS (p75)</div>
                <div className="stat-value">{vitals.cls_p75}</div>
              </div>
              <div>
                <div className="stat-label">INP (p75)</div>
                <div className="stat-value">{vitals.inp_p75 !== null ? `${vitals.inp_p75}ms` : "—"}</div>
              </div>
            </div>
          ) : (
            <p className="subtitle" style={{ margin: 0 }}>No Web Vitals samples yet.</p>
          )}
        </div>
      )}

      {activeTab === "all" && (
        <div className="panel">
          <h2>Acquisition — last 24 hours</h2>
          <p className="subtitle">
            Unique visits (via an ephemeral, non-persistent per-pageview ID — not a cookie, not a
            cross-visit user count) and top UTM sources landing on this site.
          </p>
          <div className="stat-label">Unique visits (24h)</div>
          <div className="stat-value" style={{ marginBottom: 16 }}>{dau}</div>
          <table>
            <thead><tr><th>Source</th><th>Medium</th><th>Campaign</th><th>Sessions</th></tr></thead>
            <tbody>
              {topUtm.map((u, i) => (
                <tr key={i}>
                  <td>{u.source}</td>
                  <td className="subtitle">{u.medium ?? "—"}</td>
                  <td className="subtitle">{u.campaign ?? "—"}</td>
                  <td className="subtitle" style={{ fontFamily: "var(--mono)" }}>{u.sessions}</td>
                </tr>
              ))}
              {topUtm.length === 0 && <tr><td colSpan={4} className="subtitle">No UTM-tagged traffic yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel">
        <h2>Script load time{activeTab !== "all" ? ` — ${vendorLabel(activeTab).label}` : " by vendor"}</h2>
        <p className="subtitle">
          Real, measured download + parse time per vendor script, last 24 hours. This is a direct
          measurement, not an estimate of how much a script delays your Largest Contentful Paint — a
          true LCP-impact number needs cross-site comparison (pages with the tag vs without it), which
          isn&apos;t something one site&apos;s own traffic can produce honestly.
        </p>
        <table>
          <thead><tr><th>Vendor</th><th>Avg load time</th><th>P75 load time</th><th>Samples</th></tr></thead>
          <tbody>
            {(activeTab === "all" ? scriptTimings : scriptTimings.filter((s) => s.vendor === activeTab)).map((s) => (
              <tr key={s.vendor}>
                <td>{vendorLabel(s.vendor).label}</td>
                <td className="subtitle" style={{ fontFamily: "var(--mono)" }}>{s.avg_ms}ms</td>
                <td className="subtitle" style={{ fontFamily: "var(--mono)" }}>{s.p75_ms}ms</td>
                <td className="subtitle">{s.sample_count}</td>
              </tr>
            ))}
            {(activeTab === "all" ? scriptTimings : scriptTimings.filter((s) => s.vendor === activeTab)).length === 0 && (
              <tr><td colSpan={4} className="subtitle">No script timing samples yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showConsentPanel && (
        <div className="panel">
          <h2>Consent — last 24 hours</h2>
          <p className="subtitle">Analytics-storage consent state on GA4/Google Ads fires. Requires Consent Mode v2 wiring to be meaningful.</p>
          {consentTotal > 0 ? (
            <>
              <div className="consent-bar">
                <div className="consent-seg granted" style={{ width: `${(consent.granted / consentTotal) * 100}%` }} />
                <div className="consent-seg denied" style={{ width: `${(consent.denied / consentTotal) * 100}%` }} />
                <div className="consent-seg unknown" style={{ width: `${(consent.unknown / consentTotal) * 100}%` }} />
              </div>
              <p className="subtitle" style={{ margin: 0 }}>
                <span style={{ color: "var(--ok)" }}>■</span> Granted {consent.granted} &nbsp;
                <span style={{ color: "var(--critical)" }}>■</span> Denied {consent.denied} &nbsp;
                <span style={{ color: "var(--text-dim)" }}>■</span> Unknown {consent.unknown}
              </p>
            </>
          ) : (
            <p className="subtitle" style={{ margin: 0 }}>No consent-tagged GA4/Google Ads events yet.</p>
          )}
        </div>
      )}

      <div className="panel">
        <h2>GTM friendly tag names</h2>
        <p className="subtitle">
          Connect your Google Tag Manager account so GTM change alerts say the tag&apos;s actual name
          (e.g. &quot;Purchase&quot;) instead of a numeric ID. This needs its own Google OAuth setup on
          the server first — see the README. Read-only access only.
        </p>
        <a className="btn" href={`/api/gtm-oauth/start?site_id=${site.id}`} style={{ textDecoration: "none", display: "inline-block" }}>
          Connect Google Tag Manager
        </a>
      </div>

      <div className="panel">
        <h2>Install snippet</h2>
        <p className="subtitle">Paste once into this site&apos;s &lt;head&gt;, or use the GTM URL-param method if head access isn&apos;t available.</p>
        <pre className="snippet">{snippet}</pre>
      </div>

      <div className="panel">
        <h2>Script allowlist</h2>
        <p className="subtitle">
          One hostname per line. Any script domain seen on checkout/cart/payment pages that isn&apos;t
          on this list raises a critical Magecart-style alert.
        </p>
        <textarea rows={6} value={allowlist} onChange={(e) => setAllowlist(e.target.value)} placeholder={"googletagmanager.com\nstripe.com"} />
        <div style={{ marginTop: 12 }}>
          <button className="btn" onClick={saveAllowlist}>Save allowlist</button>
        </div>
      </div>

      <div className="panel">
        <h2>Recent script findings</h2>
        <table>
          <thead><tr><th>Time</th><th>Type</th><th>Domain</th><th>Page</th><th>Severity</th></tr></thead>
          <tbody>
            {findings.map((f) => (
              <tr key={f.id}>
                <td className="subtitle">{new Date(f.created_at).toLocaleString()}</td>
                <td>{f.finding_type}</td>
                <td>{f.domain ?? "—"}</td>
                <td>{f.page_path ?? "—"}</td>
                <td><span className={`badge ${f.severity === "critical" ? "critical" : f.severity === "medium" ? "warning" : "info"}`}>{f.severity}</span></td>
              </tr>
            ))}
            {findings.length === 0 && <tr><td colSpan={5} className="subtitle">No findings yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="panel" style={{ display: "flex", gap: 12 }}>
        <button className="btn" onClick={toggleStatus}>{site.status === "active" ? "Pause monitoring" : "Resume monitoring"}</button>
        <button className="btn danger" onClick={deleteSite}>Delete site</button>
      </div>
    </div>
  );
}
