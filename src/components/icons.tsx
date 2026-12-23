import { Camera, CircleHelp, Gamepad2, Laptop, Monitor, Plug, Printer, Server, Smartphone, Speaker, Tablet, Tv, type LucideIcon } from "lucide-react";

const MAP: Record<string, LucideIcon> = {
  desktop: Monitor, laptop: Laptop, phone: Smartphone, tablet: Tablet, tv: Tv, game: Gamepad2, printer: Printer, camera: Camera, iot: Plug, speaker: Speaker, server: Server,
};
export function ClientIcon({ icon, size = 16 }: { icon?: string; size?: number }) {
  const I = MAP[icon ?? ""] ?? CircleHelp;
  return <I size={size} strokeWidth={1.7} aria-hidden />;
}
