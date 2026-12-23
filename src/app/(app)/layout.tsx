import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { currentUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { siteName, timezone } = await getSetting("general");
  return <Shell session={{ username: user.username, role: user.role, totpEnabled: user.totpEnabled, siteName, timezone }}>{children}</Shell>;
}
