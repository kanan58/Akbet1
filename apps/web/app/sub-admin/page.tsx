"use client";
import dynamic from "next/dynamic";
import { useGuard } from "../../src/ui";

const SubAdminDashboard = dynamic(() => import("../../src/components/dashboards/SubAdminDashboard"), {
  ssr: false,
  loading: () => <main className="wrap wide"><p className="muted">...</p></main>,
});

export default function SubAdminPage() {
  const me = useGuard(["sub_admin", "super_admin"]);
  if (!me) return <main className="wrap wide"><p className="muted">...</p></main>;
  return <SubAdminDashboard />;
}
