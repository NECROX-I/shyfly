const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers");
const flow = require("../utils/orderFlow");
const candy = require("../utils/candy");
const Coupon = require("../models/Coupon");
const couponInput = require("../utils/couponInput");
const { redact, describe } = require("../middleware/audit");

test("orderFlow: forward moves are fine, skipping steps too", () => {
  assert.equal(flow.canTransition("placed", "confirmed").ok, true);
  assert.equal(flow.canTransition("placed", "delivered").ok, true);
  assert.equal(flow.canTransition("shipped", "shipped").ok, true);
});
test("orderFlow: going back needs force", () => {
  const r = flow.canTransition("delivered", "packed");
  assert.equal(r.ok, false);
  assert.match(r.reason, /force/);
  const f = flow.canTransition("delivered", "packed", { force: true });
  assert.deepEqual([f.ok, f.backward], [true, true]);
});
test("orderFlow: cancelled/returned are final", () => {
  for (const from of ["cancelled", "returned"])
    for (const to of ["placed", "shipped", "delivered"])
      assert.equal(flow.canTransition(from, to, { force: true }).ok, false, `${from}→${to}`);
});
test("orderFlow: cancel only before delivery; return only after", () => {
  assert.equal(flow.canTransition("shipped", "cancelled").ok, true);
  assert.equal(flow.canTransition("delivered", "cancelled").ok, false);
  assert.equal(flow.canTransition("delivered", "returned").ok, true);
  assert.equal(flow.canTransition("shipped", "returned").ok, false);
  assert.equal(flow.canTransition("placed", "bogus").ok, false);
});
test("orderFlow.collected: only paid, live orders, minus refunds", () => {
  const o = (status, pay, total, refunded) => ({ status, total, payment: { status: pay, refundedAmount: refunded } });
  assert.equal(flow.collected(o("delivered", "paid", 1000)), 1000);
  assert.equal(flow.collected(o("placed", "pending", 1000)), 0);
  assert.equal(flow.collected(o("cancelled", "paid", 1000)), 0);
  assert.equal(flow.collected(o("delivered", "paid", 1000, 300)), 700);
  assert.equal(flow.collected(o("delivered", "refunded", 1000, 1000)), 0);
});

test("candy.rulesFrom: settings override env, percent capped at 90", () => {
  assert.equal(candy.rulesFrom({}).signupBonus, candy.RULES.signupBonus);
  const r = candy.rulesFrom({ candySignupBonus: 50, candyReferralBonus: 0, candyMaxRedeemPercent: 99 });
  assert.deepEqual([r.signupBonus, r.referralBonus, r.maxRedeemPercent], [50, 0, 90]);
});
test("candy.redeemable honours the rules passed in", () => {
  const rules = candy.rulesFrom({ candyMaxRedeemPercent: 10 });
  assert.equal(candy.redeemable(500, 1000, rules), 100); // 10% of ₹1000
  assert.equal(candy.redeemable(40, 1000, rules), 40); // balance is the limit
  assert.equal(candy.redeemable(500, 1000), 500); // default 50%
  assert.equal(candy.redeemable(-5, 1000, rules), 0);
});

const mk = (o) => new Coupon({ code: "SAVE", type: "flat", value: 100, ...o });
test("coupon: start date, per-user limit, first-order-only", () => {
  assert.match(mk({ startsAt: new Date(Date.now() + 864e5) }).compute(1000).error, /not active yet/);
  assert.equal(mk({ startsAt: new Date(Date.now() - 864e5) }).compute(1000).amount, 100);
  const once = mk({ perUserLimit: 1 });
  assert.equal(once.compute(1000, { priorCouponUses: 0 }).amount, 100);
  assert.match(once.compute(1000, { priorCouponUses: 1 }).error, /already used/);
  assert.equal(once.compute(1000).amount, 100); // anonymous check: can't know yet, enforced at checkout
  const first = mk({ firstOrderOnly: true });
  assert.equal(first.compute(1000, { priorOrders: 0 }).amount, 100);
  assert.match(first.compute(1000, { priorOrders: 2 }).error, /first order/);
});
test("coupon: old rules still work (percent cap, min order, expiry)", () => {
  assert.equal(mk({ type: "percent", value: 20, maxDiscount: 150 }).compute(2000).amount, 150);
  assert.match(mk({ minOrder: 500 }).compute(300).error, /more to use/);
  assert.match(mk({ expiresAt: new Date(Date.now() - 1000) }).compute(1000).error, /expired/);
  assert.match(mk({ usageLimit: 2, usedCount: 2 }).compute(1000).error, /fully used/);
});

test("couponInput.clean: whitelists + validates", () => {
  const c = couponInput.clean({ code: " sa ve10 ", type: "percent", value: "10", usedCount: 999, expiresAt: "2026-12-31", startsAt: "2026-12-01", perUserLimit: "1", firstOrderOnly: true });
  assert.equal(c.code, "SAVE10");
  assert.equal(c.value, 10);
  assert.equal(c.usedCount, undefined); // can't be set from the form
  assert.equal(c.expiresAt.toISOString(), "2026-12-31T18:29:59.999Z"); // 23:59:59 IST
  assert.equal(c.startsAt.toISOString(), "2026-11-30T18:30:00.000Z"); // 00:00 IST
  assert.equal(c.perUserLimit, 1);
  assert.throws(() => couponInput.clean({ code: "x", type: "flat", value: 5 }), /3–20/);
  assert.throws(() => couponInput.clean({ code: "ABC", type: "percent", value: 150 }), /100/);
  assert.throws(() => couponInput.clean({ code: "ABC", type: "flat", value: 5, startsAt: "2027-01-02", expiresAt: "2027-01-01" }), /after the expiry/);
  assert.equal(couponInput.clean({ expiresAt: "" }, { partial: true }).expiresAt, null); // clearing the date works
});

test("audit.redact hides secrets and truncates", () => {
  const s = JSON.parse(redact({ name: "A", password: "hunter2", nested: { token: "t", ok: 1 } }));
  assert.equal(s.password, "[hidden]");
  assert.equal(s.nested.token, "[hidden]");
  assert.equal(s.nested.ok, 1);
  assert.ok(redact({ x: "y".repeat(5000) }).length <= 1600);
  assert.equal(redact({}), "");
});
test("audit.describe reads entity / id / sub-action from the URL", () => {
  const id = "65f1a2b3c4d5e6f708192a3b";
  assert.deepEqual(describe("POST", `/api/admin/customers/${id}/candies?x=1`), { entity: "customers", entityId: id, sub: "candies", action: "Created customer · candies" });
  assert.equal(describe("PUT", `/api/admin/orders/${id}`).action, "Updated order");
  assert.equal(describe("DELETE", `/api/admin/reviews/${id}`).action, "Deleted review");
  assert.equal(describe("POST", `/api/admin/orders/${id}/refund`).action, "Refunded order");
  assert.equal(describe("PUT", "/api/admin/settings").entity, "settings");
});
