import type { Pool, PoolClient } from "pg";

export interface AdminAuditEntry {
  actorId: string | null;
  actorRole: string;
  action: string;
  targetId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
}

export async function logAdminAudit(db: Pool | PoolClient, entry: AdminAuditEntry): Promise<void> {
  await db.query(
    `insert into admin_audit_logs (actor_id, actor_role, action, target_id, before_state, after_state)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
    [
      entry.actorId,
      entry.actorRole,
      entry.action,
      entry.targetId ?? null,
      entry.beforeState === undefined ? null : JSON.stringify(entry.beforeState),
      entry.afterState === undefined ? null : JSON.stringify(entry.afterState),
    ],
  );
}
