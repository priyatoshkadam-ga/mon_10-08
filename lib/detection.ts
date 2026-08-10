import { pool } from "./db";
import { raiseAlert } from "./alerts";
import { findRecentGtmCause } from "./gtmDiff";
import { IncomingTagEvent, REQUIRED_PARAMS } from "./types";

export async function runInstantChecks(
  event: IncomingTagEvent,
  ctx: { site_id: string; allowlist: Set<string>; hasGtmContainer: boolean }
) {
  // 1. HTTP-level failure on the tag's own request
  // (excludes vendor "gtm" — the synthetic container_load event below has
  // its own dedicated rule; without this exclusion, one GTM-load failure
  // produced two separate alerts for the same underlying issue)
  if (event.vendor !== "gtm" && (event.status === "fail" || (event.http_status && event.http_status >= 400))) {
    await fireAlert(ctx, {
      vendor: event.vendor,
      event_name: event.event_name,
      rule_type: "http_error",
      severity: "critical",
      message: `The "${event.event_name}" tag didn't go through${event.http_status ? ` (the server responded with an error, code ${event.http_status})` : ""}. This means that action wasn't recorded.`,
      revenue_at_risk: event.revenue_value
    });
  }

  // 2. Missing a parameter that matters for attribution
  const required = REQUIRED_PARAMS[event.event_name] ?? [];
  const missing = required.filter((p) => (event as any)[p] === undefined || (event as any)[p] === null);
  if (missing.length > 0) {
    await fireAlert(ctx, {
      vendor: event.vendor,
      event_name: event.event_name,
      rule_type: "missing_param",
      severity: "critical",
      message: `The "${event.event_name}" tag fired, but it's missing information it needs (${missing.join(", ")}). It will likely be dropped or recorded incorrectly.`
    });
  }

  // 3. Consent Mode v2 mismatch
  const consent = event.consent_state;
  if (consent && needsConsentCheck(event.vendor) && consent.analytics_storage === "denied") {
    await fireAlert(ctx, {
      vendor: event.vendor,
      event_name: event.event_name,
      rule_type: "consent_mismatch",
      severity: "warning",
      message: `The "${event.event_name}" tag fired even though the visitor had not consented to analytics tracking. This data is likely being discarded, and it may also be a privacy compliance issue.`
    });
  }

  // 3b. CMP-not-wired mismatch: the cookie banner itself recorded "no" for
  // analytics, but Google's own consent signal still says "granted" (or is
  // simply absent). This is the single most common real-world consent bug —
  // a CMP gets installed and configured, but nobody wrote the code that
  // actually turns a visitor's choice into a gtag('consent','update',...)
  // call, so Google-side tags keep firing at full consent forever regardless
  // of what anyone clicks.
  if (consent && consent.cmp_source && consent.cmp_analytics === "denied" && consent.analytics_storage !== "denied") {
    await fireAlert(ctx, {
      vendor: event.vendor,
      event_name: event.event_name,
      rule_type: "cmp_not_wired",
      severity: "critical",
      message: `Your consent banner (${consent.cmp_source}) recorded that this visitor declined analytics tracking, but that decision never reached Google's own consent signal — tags are firing as if consent was granted. This usually means the CMP isn't actually connected to Consent Mode, and is a real compliance risk, not just a data-quality one.`
    });
  }

  // 4. Console errors on the page — often the real reason a tag silently stopped
  if (event.console_errors && event.console_errors > 0) {
    await pool.query(
      `insert into script_findings (site_id, finding_type, page_path, severity, evidence) values ($1,'console_error',$2,'low',$3)`,
      [ctx.site_id, event.page_path ?? null, JSON.stringify({ count: event.console_errors })]
    );
  }

  // 5. GTM container never loaded for this visit, even though a container id is configured
  if (ctx.hasGtmContainer && event.gtm_loaded === false) {
    await fireAlert(ctx, {
      vendor: "gtm",
      event_name: "container_load",
      rule_type: "gtm_not_loaded",
      severity: "critical",
      message: "Google Tag Manager did not load for this visitor at all — every tag on this page may be missing for them. Usually caused by an ad blocker, privacy tool, or network issue on their end."
    });
  }

  // 6. Magecart-style check: unknown script domain
  if (event.scripts_seen?.length) {
    const unknown = event.scripts_seen.filter((d) => !ctx.allowlist.has(d));
    if (unknown.length > 0) {
      for (const domain of unknown) {
        await pool.query(
          `insert into script_findings (site_id, finding_type, domain, page_path, severity, evidence) values ($1,'unknown_domain',$2,$3,$4,$5)`,
          [
            ctx.site_id,
            domain,
            event.page_path ?? null,
            isCheckoutPath(event.page_path) ? "critical" : "medium",
            JSON.stringify({ vendor: event.vendor, event_name: event.event_name })
          ]
        );
      }
      if (isCheckoutPath(event.page_path)) {
        await fireAlert(ctx, {
          vendor: "script-security",
          event_name: event.event_name,
          rule_type: "unknown_script",
          severity: "critical",
          message: `An unrecognized script (${unknown.join(", ")}) is running on your checkout page. If you didn't add this yourself, treat it as a possible security issue and investigate right away.`
        });
      }
    }
  }
}

function needsConsentCheck(vendor: string) {
  return vendor === "ga4" || vendor === "google_ads";
}

function isCheckoutPath(path?: string) {
  if (!path) return false;
  return /checkout|cart|payment/i.test(path);
}

async function fireAlert(
  ctx: { site_id: string },
  base: { vendor: string; event_name?: string; rule_type: string; severity: "critical" | "warning" | "info"; message: string; revenue_at_risk?: number }
) {
  const probable_cause = await findRecentGtmCause(ctx.site_id).catch(() => null);
  await raiseAlert({ site_id: ctx.site_id, ...base, probable_cause: probable_cause ?? undefined });
}

/**
 * Statistical anomaly checks — run every 5 minutes from instrumentation.ts.
 */
export async function runAnomalyDetectionForAllSites() {
  const recent = await pool.query(
    `select site_id, vendor, event_name, status from tag_events where created_at >= now() - interval '5 minutes'`
  );
  if (recent.rows.length === 0) return { checked: 0 };

  const grouped = new Map<string, { site_id: string; vendor: string; event_name: string; total: number; ok: number }>();
  for (const row of recent.rows) {
    const key = `${row.site_id}:${row.vendor}:${row.event_name}`;
    const g = grouped.get(key) ?? { site_id: row.site_id, vendor: row.vendor, event_name: row.event_name, total: 0, ok: 0 };
    g.total += 1;
    if (row.status === "ok") g.ok += 1;
    grouped.set(key, g);
  }

  const now = new Date();
  const dow = now.getUTCDay();
  const hour = now.getUTCHours();
  let checked = 0;

  for (const g of grouped.values()) {
    checked += 1;
    const baselineRes = await pool.query(
      `select * from tag_baselines where site_id=$1 and vendor=$2 and event_name=$3 and day_of_week=$4 and hour_of_day=$5`,
      [g.site_id, g.vendor, g.event_name, dow, hour]
    );
    const baseline = baselineRes.rows[0];
    if (!baseline || Number(baseline.avg_fire_count) < 3) continue;

    const currentRate = g.ok / g.total;
    const rateDrop = Number(baseline.avg_success_rate) - currentRate;
    const stddev = Number(baseline.stddev_fire_count);
    const volumeZ = stddev > 0 ? (g.total - Number(baseline.avg_fire_count)) / stddev : 0;

    if (rateDrop > 0.25) {
      await raiseAlert({
        site_id: g.site_id,
        vendor: g.vendor,
        event_name: g.event_name,
        rule_type: "fail_rate_spike",
        severity: "critical",
        message: `The "${g.event_name}" tag is failing much more than usual right now — only ${(currentRate * 100).toFixed(0)}% are succeeding, compared to its normal ${(Number(baseline.avg_success_rate) * 100).toFixed(0)}%.`,
        probable_cause: (await findRecentGtmCause(g.site_id)) ?? undefined
      });
    } else if (volumeZ < -2) {
      await raiseAlert({
        site_id: g.site_id,
        vendor: g.vendor,
        event_name: g.event_name,
        rule_type: "volume_drift",
        severity: "warning",
        message: `The "${g.event_name}" tag is firing far less often than it normally does at this time of day. It may have quietly stopped working for some visitors.`,
        probable_cause: (await findRecentGtmCause(g.site_id)) ?? undefined
      });
    }
  }

  return { checked };
}
