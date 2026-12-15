"use client";
import dynamic from "next/dynamic";
import { BrandSplash } from "../../src/components/BrandLogo";
import { useGuard } from "../../src/ui";

const CustomerDashboard = dynamic(() => import("../../src/components/dashboards/CustomerDashboard"), {
  ssr: false,
  loading: () => <main className="wrap"><BrandSplash /></main>,
});

export default function Home() {
  const me = useGuard(["customer"]);
  if (!me) return <main className="wrap"><BrandSplash /></main>;
  return <CustomerDashboard />;
}
