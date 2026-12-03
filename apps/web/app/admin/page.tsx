"use client";
import dynamic from "next/dynamic";
import { useGuard } from "../../src/ui";

const SubAdminDashboard = dynamic(() => import("../../src/components/dashboards/SubAdminDashboard"), {
  ssr: false,
  loading: () => <main className="wrap wide"><p className="muted">...</p></main>,
});

const SuperAdminDashboard = dynamic(() => import("../../src/components/dashboards/SuperAdminDashboard"), {
  ssr: false,
  loading: () => <main className="wrap wide"><p className="muted">...</p></main>,
});

export default function Admin() {
  const me = useGuard(["super_admin", "sub_admin"]);
  if (!me) return <main className="wrap wide"><p className="muted">...</p></main>;
  return me.role === "super_admin" ? <SuperAdminDashboard /> : <SubAdminDashboard />;
}
