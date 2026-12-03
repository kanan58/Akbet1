"use client";
import dynamic from "next/dynamic";
import { useGuard } from "../../src/ui";

const CustomerDashboard = dynamic(() => import("../../src/components/dashboards/CustomerDashboard"), {
  ssr: false,
  loading: () => <main className="wrap"><p className="muted">...</p></main>,
});

export default function Home() {
  const me = useGuard(["customer"]);
  if (!me) return <main className="wrap"><p className="muted">...</p></main>;
  return <CustomerDashboard />;
}
