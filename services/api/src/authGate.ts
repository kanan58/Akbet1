// Rules for "is this email good enough to let the person in". Pure functions, no database.

export const normalizeEmail = (e: string): string => e.trim().toLowerCase();

export type Block = { status: number; code: string; error: string };

// Anyone can type any email when they sign up, so an unverified email proves nothing.
//  - Staff (agent, sub_admin, super_admin) ALWAYS need a verified email.
//  - Customers need one unless REQUIRE_EMAIL_VERIFICATION=false (staging/testing only).
export function gate(role: string, emailVerified: boolean, requireForCustomers: boolean): Block | null {
  if (emailVerified) return null;
  if (role !== "customer" || requireForCustomers)
    return { status: 403, code: "EMAIL_NOT_VERIFIED", error: "Please verify your email address first" };
  return null;
}
