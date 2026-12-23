import { db } from "@/lib/db";

/** Used by Docker and systemd health checks. Reveals nothing about the network. */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "error" }, { status: 503 });
  }
}
export const dynamic = "force-dynamic";
