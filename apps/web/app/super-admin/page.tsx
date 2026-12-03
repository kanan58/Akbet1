"use client";
import dynamic from "next/dynamic";
import { useGuard } from "../../src/ui";

const SuperAdminDashboard = dynamic(() => import("../../src/components/dashboards/SuperAdminDashboard"), {
  ssr: false,
  loading: () => <main className="wrap wide"><p className="muted">...</p></main>,
});

export default function SuperAdminPage() {
  const me = useGuard(["super_admin"]);
  if (!me) return <main className="wrap wide"><p className="muted">...</p></main>;
  return <SuperAdminDashboard />;
}
