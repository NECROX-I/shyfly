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
