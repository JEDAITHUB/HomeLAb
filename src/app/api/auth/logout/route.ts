import { api, audit } from "@/lib/api";
import { destroySession } from "@/lib/auth";

export const POST = api({ role: "viewer" }, async ({ user, ip }) => {
  await destroySession();
  await audit({ actor: user.username, source: "ui", action: "logout", ip });
});
