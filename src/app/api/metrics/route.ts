import { z } from "zod";
import { api } from "@/lib/api";
import { getMetrics } from "@/lib/collector";

export const GET = api({ role: "viewer" }, async ({ query }) => getMetrics(z.enum(["1h", "1d", "1w", "1m"]).parse(query.get("range") ?? "1d")));
