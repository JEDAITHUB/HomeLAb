import { api } from "@/lib/api";
import { containerLogs } from "@/lib/actions";

export const GET = api({ role: "viewer" }, async ({ query }) => ({ logs: await containerLogs(query.get("id") ?? "") }));
