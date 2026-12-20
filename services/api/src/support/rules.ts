// Who may see, answer and move a support ticket. Pure functions (no database), so the security rules are unit-tested on their own;
// the routes call these and ALSO filter in SQL, so a mistake in one place is caught by the other.

export type Role = "customer" | "agent" | "sub_admin" | "super_admin";
export const STATUSES = ["OPEN", "IN_REVIEW", "RESOLVED", "ESCALATED"] as const;
export type Status = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is Status => (STATUSES as readonly unknown[]).includes(v);

export interface Actor { id: string; role: Role }
export interface Ticket { customer_id: string; agent_id: string | null; assigned_to: string | null; status: Status }

export const isStaff = (r: Role): boolean => r === "agent" || r === "sub_admin" || r === "super_admin";
export const isSupportLead = (r: Role): boolean => r === "sub_admin" || r === "super_admin";

// Limits that keep one account from flooding the queue.
export const MAX_ACTIVE_THREADS = 3;
export const MAX_THREADS_PER_DAY = 10;
export const MAX_THREAD_MESSAGES = 400;

/** Customers: their own tickets only. Agents: tickets of their own customers, or tickets they took. Sub-admins and super admins: all. */
export function canView(u: Actor, t: Ticket): boolean {
  if (u.role === "customer") return t.customer_id === u.id;
  if (u.role === "agent") return t.agent_id === u.id || t.assigned_to === u.id;
  return isSupportLead(u.role);
}

/** Replying and writing notes: staff who may view the ticket (a customer posts through their own endpoint). */
export function canStaffPost(u: Actor, t: Ticket): boolean {
  return isStaff(u.role) && canView(u, t);
}

/** Taking a ticket: an agent may take an unassigned ticket of their own customers; sub-admins and super admins may take any ticket (also from another staff member). */
export function canClaim(u: Actor, t: Ticket): boolean {
  if (!isStaff(u.role) || !canView(u, t)) return false;
  if (isSupportLead(u.role)) return true;
  return t.assigned_to === null || t.assigned_to === u.id;
}

/** Status moves. Customers never set a status. Agents: everything except leaving ESCALATED (only the support team takes it over). Support team: any change. */
export function canTransition(u: Actor, t: Ticket, to: Status): boolean {
  if (!isStaff(u.role) || !canView(u, t) || t.status === to) return false;
  if (isSupportLead(u.role)) return true;
  return t.status !== "ESCALATED";
}

/** The tier a ticket can be handed to: sub-admins (the "Sub-Agent" desk). */
export const isAssignee = (role: string): boolean => role === "sub_admin";

/** Longest message a person can type into the chat (customers and staff). Longer text is refused, never silently cut. */
export const CHAT_MAX = 500;

/** Handing a ticket to the Sub-Agent desk: staff who may view it. Agents only while it is not already ESCALATED (then only the support team moves it on); nobody on a closed ticket. */
export function canAssign(u: Actor, t: Ticket): boolean {
  if (!isStaff(u.role) || !canView(u, t) || t.status === "RESOLVED") return false;
  return isSupportLead(u.role) || t.status !== "ESCALATED";
}

/** Which statuses this staff member can move this ticket to (drives the buttons). */
export function allowedStatuses(u: Actor, t: Ticket): Status[] {
  return STATUSES.filter((s) => canTransition(u, t, s));
}

/** Internal notes are for staff only: a customer view never contains them, and only staff can write them. */
export interface Msg { internal: boolean }
export function visibleTo<T extends Msg>(role: Role, msgs: T[]): T[] {
  return isStaff(role) ? msgs : msgs.filter((m) => !m.internal);
}
export function canWriteInternal(role: Role): boolean {
  return isStaff(role);
}

/** What a customer sees as the sender of a staff message: no staff ids, no roles beyond "agent" / "support". */
export function senderLabelForCustomer(senderRole: string): "customer" | "bot" | "agent" | "support" {
  if (senderRole === "customer" || senderRole === "bot" || senderRole === "agent") return senderRole;
  return "support";
}

/** Idempotency keys are client generated; keep them boring. */
export const isSafeKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(k);
