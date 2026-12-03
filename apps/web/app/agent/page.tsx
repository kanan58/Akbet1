"use client";
import dynamic from "next/dynamic";
import { useGuard } from "../../src/ui";

const AgentDashboard = dynamic(() => import("../../src/components/dashboards/AgentDashboard"), {
  ssr: false,
  loading: () => <main className="wrap"><p className="muted">...</p></main>,
});

export default function AgentPage() {
  const me = useGuard(["agent"]);
  if (!me) return <main className="wrap"><p className="muted">...</p></main>;
  return <AgentDashboard />;
}
