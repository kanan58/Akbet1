"use client";
import { lazy, Suspense, type ReactNode } from 'react';
import { useLoad } from './ui';

// Each dashboard is a separate chunk, so customers never download admin code.
const SuperAdmin = lazy(() => import('./SuperAdminDashboard'));
const SubAdmin = lazy(() => import('./SubAdminDashboard'));
const Agent = lazy(() => import('./AgentDashboard'));

/** Render after Firebase sign-in. `customerApp` is your existing customer UI. */
export default function RoleRouter({ customerApp }: { customerApp: ReactNode }) {
  const me = useLoad<{ email: string; role: string }>('/me');
  if (me.loading) return <p style={{ padding: 16 }}>Loading…</p>;
  if (me.error) return <p role="alert" style={{ padding: 16, color: '#b91c1c' }}>{me.error}</p>;
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}>
      {me.data!.role === 'super_admin' ? (
        <SuperAdmin />
      ) : me.data!.role === 'sub_admin' ? (
        <SubAdmin />
      ) : me.data!.role === 'agent' ? (
        <Agent />
      ) : (
        customerApp
      )}
    </Suspense>
  );
}
