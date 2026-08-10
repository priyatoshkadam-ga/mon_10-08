import { pool } from "@/lib/db";
import DashboardClient from "./DashboardClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const sitesRes = await pool.query("select * from sites order by created_at desc");
  const eventsRes = await pool.query("select * from tag_events order by created_at desc limit 50");
  const alertsRes = await pool.query(
    `select a.*, s.domain from alerts a join sites s on s.id = a.site_id order by a.created_at desc limit 10`
  );

  return (
    <DashboardClient initialSites={sitesRes.rows} initialEvents={eventsRes.rows} initialAlerts={alertsRes.rows} />
  );
}
