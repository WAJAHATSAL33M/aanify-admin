export const PLANS = ["plus", "premium"];
export const CHANNELS = ["easypaisa", "bank", "complimentary"];
export function membershipExpiry(existing, plan, days, now) {
  if (!PLANS.includes(plan) || !Number.isInteger(days) || days < 1 || days > 366) throw new Error("Invalid plan or membership duration.");
  const active = existing?.status === "active" && existing.expiresAtMs > now;
  if (active && existing.plan !== plan) throw new Error("An active manual membership has a different plan. Review it before changing the plan.");
  return (active ? existing.expiresAtMs : now) + days * 86400000;
}
export function normalizeReference(reference) {
  return reference.trim().toUpperCase().replace(/[\s-]/g, "");
}
