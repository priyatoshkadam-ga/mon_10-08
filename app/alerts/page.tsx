"use client";

import { useEffect, useState } from "react";

type Alert = {
  id: string;
  domain: string;
  vendor: string;
  event_name: string | null;
  severity: string;
  message: string;
  probable_cause: string | null;
  status: "open" | "acked" | "resolved";
  created_at: string;
};

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [filter, setFilter] = useState<"open" | "all">("open");

  async function load() {
    const res = await fetch("/api/alerts");
    const json = await res.json();
    setAlerts(json.alerts ?? []);
  }

  useEffect(() => {
    load();
  }, []);

  async function setStatus(id: string, status: "open" | "acked" | "resolved") {
    await fetch(`/api/alerts/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status })
    });
    load();
  }

  const visible = filter === "open" ? alerts.filter((a) => a.status !== "resolved") : alerts;

  return (
    <div>
      <h1>Alerts</h1>
      <p className="subtitle">Every alert that fired, with the probable cause when a correlated GTM change was found.</p>

      <div className="tabs">
        <button className={`tab ${filter === "open" ? "active" : ""}`} onClick={() => setFilter("open")}>Open + acknowledged</button>
        <button className={`tab ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>All, including resolved</button>
      </div>

      <div className="panel">
        <table>
          <thead>
            <tr><th>Time</th><th>Site</th><th>Tag</th><th>Severity</th><th>Message</th><th>Probable cause</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {visible.map((a) => (
              <tr key={a.id}>
                <td className="subtitle" style={{ fontFamily: "var(--mono)" }}>{new Date(a.created_at).toLocaleString()}</td>
                <td>{a.domain}</td>
                <td>{a.vendor} {a.event_name ?? ""}</td>
                <td><span className={`badge ${a.severity}`}>{a.severity}</span></td>
                <td>{a.message}</td>
                <td className="subtitle">{a.probable_cause ?? "—"}</td>
                <td>{a.status}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {a.status === "open" && (
                    <button className="btn" style={{ padding: "4px 10px", fontSize: 12, marginRight: 6 }} onClick={() => setStatus(a.id, "acked")}>
                      Acknowledge
                    </button>
                  )}
                  {a.status !== "resolved" && (
                    <button className="btn" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setStatus(a.id, "resolved")}>
                      Resolve
                    </button>
                  )}
                  {a.status === "resolved" && (
                    <button className="btn" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setStatus(a.id, "open")}>
                      Reopen
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={8} className="subtitle">No alerts here — that&apos;s a good sign.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
