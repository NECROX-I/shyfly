const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q, run } = require("./helpers");

const credits = [];
stub("utils/candy", { credit: async (...a) => { credits.push(a); return 1; } });
stub("utils/email", { sendReturnUpdate: async () => {}, sendReturnRequested: async () => {}, notifyTo: async () => "" });
stub("models/Settings", { findOne: () => q(null) });
stub("models/Product", { find: () => q([]), updateOne: async () => ({}) });
stub("models/Order", { findOne: async () => null });
let rr;
stub("models/ReturnRequest", { findById: () => q(rr), STATUSES: ["requested", "approved", "rejected", "received", "refunded", "exchanged", "closed"] });
const { updateReturn } = require("../controllers/returnController");

const mk = (order = {}) => {
  const o = {
    orderNumber: "SHY-9", user: "u1", total: 1000, status: "delivered", candyUsed: 100, candyReturned: 0, candyRefunded: false,
    items: [{ variantId: "v1", qty: 1 }], payment: { method: "cod", status: "paid" }, timeline: [], saves: 0,
    async save() { this.saves++; }, ...order,
  };
  rr = { _id: { toString: () => "abcdef123456" }, status: "requested", type: "return", adminNote: "", candyRefunded: 0, restocked: false, history: [], items: [{ variantId: "v1", qty: 1 }], order: o, saves: 0, async save() { this.saves++; } };
  return o;
};
const put = (body) => run(updateReturn, { params: { id: "r1" }, body });

test("returns: can't give back more candies than the order used", async () => {
  const o = mk();
  const r = await put({ candyRefund: 150 });
  assert.equal(r.err.statusCode, 400);
  assert.match(r.err.message, /at most 100/);
  assert.equal(o.saves, 0);
  assert.equal(credits.length, 0);
});
test("returns: negative / guest orders rejected", async () => {
  mk();
  assert.equal((await put({ candyRefund: -5 })).err.statusCode, 400);
  mk({ user: undefined });
  assert.match((await put({ candyRefund: 10 })).err.message, /guest/);
});
test("returns: partial candy refund credits the wallet once and tracks what's left", async () => {
  const o = mk();
  const r = await put({ status: "approved", candyRefund: 60 });
  assert.equal(r.err, null);
  assert.equal(o.candyReturned, 60);
  assert.equal(rr.candyRefunded, 60);
  assert.equal(credits.length, 1);
  assert.deepEqual(credits[0].slice(0, 3), ["u1", 60, "refund"]);
  assert.match(rr.history.at(-1).note, /60 candies returned/);
  // 40 left → asking for 50 fails, 40 works
  assert.match((await put({ candyRefund: 50 })).err.message, /at most 40/);
  assert.equal((await put({ candyRefund: 40 })).err, null);
  assert.equal(o.candyReturned, 100);
  assert.match((await put({ candyRefund: 1 })).err.message, /No candies are left/);
});
test("returns: no candyRefund → wallet untouched", async () => {
  credits.length = 0;
  mk();
  await put({ status: "approved", adminNote: "ok" });
  assert.equal(credits.length, 0);
});
test("returns: candies already refunded by a cancellation can't be given back again", async () => {
  mk({ candyRefunded: true });
  assert.match((await put({ candyRefund: 10 })).err.message, /No candies are left/);
});

// ── 💳 Shyfly Pay: the wallet-paid part of a refund goes back to the wallet first ──
const wallet = require("../utils/wallet");
const wcredits = [];
wallet.credit = async (...a) => { wcredits.push(a); return 1; };

test("returns: refund on a part-wallet order → wallet part to Shyfly Pay, the rest to the original method", async () => {
  wcredits.length = 0;
  const o = mk({ walletUsed: 300, walletRefunded: 0, candyUsed: 0 });
  const r = await put({ status: "approved", refund: true, refundAmount: 500 });
  assert.equal(r.err, null);
  assert.equal(wcredits.length, 1);
  assert.deepEqual(wcredits[0].slice(0, 3), ["u1", 300, "refund"]);
  assert.equal(o.walletRefunded, 300);
  assert.equal(o.payment.refundedAmount, 500);
  assert.match(rr.history.at(-1).note, /₹200 refunded manually.*₹300 returned to Shyfly Pay/);
  // a second refund of ₹200 → wallet part is used up, nothing more goes to the wallet
  const r2 = await put({ refund: true, refundAmount: 200 });
  assert.equal(r2.err, null);
  assert.equal(wcredits.length, 1);
  assert.equal(o.walletRefunded, 300);
});
test("returns: fully wallet-paid order → the whole refund goes to the wallet, never to Razorpay", async () => {
  wcredits.length = 0;
  const o = mk({ walletUsed: 1000, walletRefunded: 0, candyUsed: 0, payment: { method: "wallet", status: "paid" } });
  const r = await put({ status: "approved", refund: true, refundAmount: 1000 });
  assert.equal(r.err, null);
  assert.deepEqual(wcredits[0].slice(0, 3), ["u1", 1000, "refund"]);
  assert.equal(o.payment.status, "refunded");
  assert.doesNotMatch(rr.history.at(-1).note, /original payment method|manually/);
});
test("returns: can't refund more than the order total", async () => {
  mk({ walletUsed: 300, candyUsed: 0 });
  wcredits.length = 0;
  assert.match((await put({ refund: true, refundAmount: 1200 })).err.message, /exceeds the order total/);
  assert.equal(wcredits.length, 0);
});
