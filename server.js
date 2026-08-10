const { createServer } = require("http");
const next = require("next");
const cron = require("node-cron");
const jobs = require("./jobs");
const synthetic = require("./synthetic");

const dev = process.env.NODE_ENV !== "production";
const port = process.env.PORT || 3000;
const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  createServer((req, res) => handle(req, res)).listen(port, () => {
    console.log(`> GA4FIX ready on port ${port}`);

    cron.schedule("*/5 * * * *", () => {
      jobs.runAnomalyDetectionForAllSites().catch((err) => console.error("[cron] anomaly detection failed", err));
    });

    cron.schedule("* * * * *", () => {
      jobs.runGtmSnapshotForAllSites().catch((err) => console.error("[cron] gtm snapshot failed", err));
    });

    cron.schedule("0 3 * * *", () => {
      jobs.recomputeBaselines().catch((err) => console.error("[cron] baseline recompute failed", err));
    });

    cron.schedule("*/30 * * * *", () => {
      jobs.recomputeEventRegistryAndCheckMissing().catch((err) => console.error("[cron] event registry check failed", err));
    });

    // Every 10 minutes, not more often — each run launches a real headless
    // browser per site, meaningfully heavier than the other jobs. See
    // synthetic.js for the RAM/instance-size requirements this needs.
    cron.schedule("*/10 * * * *", () => {
      synthetic.runSyntheticChecks().catch((err) => console.error("[cron] synthetic check failed", err));
    });

    console.log("[ga4fix] background jobs scheduled (anomaly:5m, gtm-diff:60s, baseline:nightly, registry:30m, synthetic:10m)");
  });
});
