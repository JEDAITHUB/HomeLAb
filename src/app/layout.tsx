import type { Metadata, Viewport } from "next";
import { getSetting } from "@/lib/settings";
import "./globals.css";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export async function generateMetadata(): Promise<Metadata> {
  const { siteName } = await getSetting("general");
  return { title: siteName, description: "Network and server command center", robots: { index: false } };
}

// Applied before first paint so dark mode doesn't flash. Light is the default.
const themeScript = `try{if(localStorage.theme==="dark")document.documentElement.dataset.theme="dark"}catch{}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
