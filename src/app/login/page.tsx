import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getSetting } from "@/lib/settings";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  const setup = (await db.user.count()) === 0;
  return <AuthForm setup={setup} needsCode={!!process.env.HOMELAB_SETUP_TOKEN} siteName={(await getSetting("general")).siteName} />;
}
