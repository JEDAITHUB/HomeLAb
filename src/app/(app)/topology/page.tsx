import { TopologyView } from "@/components/topology/topology-view";

export default async function TopologyPage({ searchParams }: { searchParams: Promise<{ kiosk?: string }> }) {
  return <TopologyView kiosk={(await searchParams).kiosk === "1"} />;
}
