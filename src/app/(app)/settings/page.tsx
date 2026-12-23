import { redirect } from "next/navigation";
import { SettingsView } from "@/components/settings/settings-view";
import { currentUser } from "@/lib/auth";

export default async function SettingsPage() {
  if ((await currentUser())?.role !== "super_admin") redirect("/");
  return <SettingsView />;
}
