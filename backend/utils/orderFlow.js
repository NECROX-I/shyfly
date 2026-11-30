// Order status rules for the admin panel — pure functions, no DB.
const FLOW = [
  "placed",
  "confirmed",
  "packed",
  "shipped",
  "out_for_delivery",
  "delivered",
];
const ALL = [...FLOW, "cancelled", "returned"];
const LABEL = (s) => String(s).replace(/_/g, " ");

// Can an order move from `from` to `to`?  → { ok, reason?, backward? }
// Forward moves (even skipping steps) are fine. Going back needs { force: true } (a mis-click fix).
// Cancelled / returned orders are final: stock and candies were already handed back.
exports.canTransition = (from, to, { force = false } = {}) => {
  if (!ALL.includes(to)) return { ok: false, reason: "Invalid status" };
  if (from === to) return { ok: true };
  if (from === "cancelled")
    return {
      ok: false,
      reason: "A cancelled order can’t be reopened — create a new order instead.",
    };
  if (from === "returned")
    return { ok: false, reason: "A returned order can’t be changed." };
  if (to === "cancelled")
    return from === "delivered"
      ? {
          ok: false,
          reason: "A delivered order can’t be cancelled — use Returns instead.",
        }
      : { ok: true };
  if (to === "returned")
    return from === "delivered"
      ? { ok: true }
      : { ok: false, reason: "Only delivered orders can be marked returned." };
  const i = FLOW.indexOf(from);
  const j = FLOW.indexOf(to);
  if (i < 0 || j < 0) return { ok: false, reason: "Invalid status" };
  if (j > i) return { ok: true };
  return force
    ? { ok: true, backward: true }
    : {
        ok: false,
        reason: `Moving back from “${LABEL(from)}” to “${LABEL(to)}” needs the “force” option.`,
      };
};

// statuses an admin can pick next (for the UI)
exports.nextOptions = (from) =>
  ALL.filter((s) => s !== from && exports.canTransition(from, s, { force: true }).ok).map(
    (s) => ({ status: s, needsForce: !!exports.canTransition(from, s).reason }),
  );

// Money that really came in: paid orders that are still live, minus refunds. Pure — used by the dashboard + tests.
exports.collected = (o) => {
  if (!o || ["cancelled", "returned"].includes(o.status)) return 0;
  if (o.payment?.status !== "paid" && o.payment?.status !== "refunded") return 0;
  return Math.max(0, (o.total || 0) - (o.payment?.refundedAmount || 0));
};
exports.FLOW = FLOW;
exports.ALL = ALL;
