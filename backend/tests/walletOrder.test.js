const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { stub, q, run } = require("./helpers");

// ── fakes ──
const st = { wallet: 0 }; // the one customer's real balance in the "database"
const ledger = [];
const stock = { v1: 10 };
const rz = { orders: [], refunds: [], failRefund: false };
const productCalls = [];
let failSave = false;
let price = 500;

// razorpay SDK
const rzFile = require.resolve("razorpay");
require.cache[rzFile] = {
  id: rzFile, filename: rzFile, loaded: true, children: [], paths: [],
  exports: class { constructor() { this.orders = { create: async (o) => { rz.orders.push(o); return { id: "order_rz1", amount: o.amount }; } }; this.payments = { refund: async (id, o) => { if (rz.failRefund) throw new Error("rzp down"); rz.refunds.push({ id, ...o }); return { id: "rfnd_1" }; } }; } },
};
process.env.RAZORPAY_KEY_ID = "rzp_test_x";
process.env.RAZORPAY_KEY_SECRET = "secret123";

stub("utils/email", { sendStatusUpdate: async () => {}, notifyTo: async () => "" });
stub("utils/notify", { orderPlaced: async () => {} });
stub("models/Settings", { findOne: () => q(null) });
stub("models/Coupon", { findOne: async () => null, updateOne: async () => ({ modifiedCount: 1 }) });
stub("models/ReturnRequest", { find: () => q([]) });
stub("models/CandyTransaction", { create: async () => {} });
stub("models/WalletTopup", {});
stub("models/WalletTransaction", { create: async (r) => ledger.push(r) });
stub("models/User", {
  findByIdAndUpdate: (_id, upd) => { st.wallet += upd.$inc.wallet; return q({ wallet: st.wallet }); },
  findOneAndUpdate: (f, upd) => { if (st.wallet < f.wallet.$gte) return q(null); st.wallet += upd.$inc.wallet; return q({ wallet: st.wallet }); },
  updateOne: async (f, u) => { if (u.$inc?.wallet) st.wallet += u.$inc.wallet; return { modifiedCount: 1 }; },
});
const variants = [{ _id: "v1", size: "M", color: "Red" }];
variants.id = (id) => { const v = variants.find((x) => String(x._id) === String(id)); return v && { ...v, get stock() { return stock.v1; } }; };
stub("models/Product", {
  find: () => q([{ _id: "p1", name: "Jhumka", slug: "jhumka", price, images: [{ url: "u" }], variants }]),
  updateOne: async (f, u) => {
    productCalls.push(u);
    const d = u.$inc["variants.$.stock"] ?? u.$inc["variants.$[v].stock"];
    if (d < 0 && stock.v1 < -d) return { modifiedCount: 0 };
    stock.v1 += d;
    return { modifiedCount: 1 };
  },
});
class FakeOrder {
  constructor(d) { Object.assign(this, d); this.orderNumber = "SHY-W1"; this._id = "o1"; this.createdAt = new Date(); this.customer = d.customer; }
  async validate() {}
  async save() { if (failSave) throw new Error("db down"); FakeOrder.saved.push(this); }
}
FakeOrder.saved = [];
stub("models/Order", FakeOrder);

const ctl = require("../controllers/orderController");

const mkUser = () => ({ _id: "u1", wallet: st.wallet, candies: 0, addresses: [{ pincode: "411001", line1: "5 mg road" }], phone: "9811122233", save: async () => {}, constructor: { exists: async () => null } });
const body = (o = {}) => ({
  customer: { name: "Meera", phone: "9811122233" },
  address: { line1: "5 MG Road", city: "Pune", state: "MH", pincode: "411001" },
  items: [{ productId: "p1", variantId: "v1", qty: 2 }], // 2 × ₹500 = ₹1000 → free shipping, total ₹1000
  paymentMethod: "cod",
  ...o,
});
const place = (b, user = mkUser()) => run(ctl.placeOrder, { body: b, user });
const reset = (wallet) => { st.wallet = wallet; ledger.length = 0; stock.v1 = 10; rz.orders.length = 0; rz.refunds.length = 0; rz.failRefund = false; productCalls.length = 0; FakeOrder.saved.length = 0; failSave = false; };

test("pay fully with Shyfly Pay: order is paid + confirmed on the spot, balance and ledger updated, no Razorpay", async () => {
  reset(1500);
  const r = await place(body({ paymentMethod: "wallet" }));
  assert.equal(r.err, null);
  assert.equal(r.status, 201);
  const o = r.body.order;
  assert.deepEqual([o.total, o.walletUsed, o.payment.method, o.payment.status, o.status], [1000, 1000, "wallet", "paid", "confirmed"]);
  assert.equal(r.body.razorpay, undefined);
  assert.equal(st.wallet, 500);
  assert.deepEqual([ledger[0].amount, ledger[0].type, ledger[0].balanceAfter], [-1000, "spend", 500]);
  assert.equal(rz.orders.length, 0);
});
test("'use wallet' + online: wallet pays what it can, Razorpay is charged only the rest", async () => {
  reset(300);
  const r = await place(body({ paymentMethod: "razorpay", useWallet: true }));
  assert.equal(r.err, null);
  const o = r.body.order;
  assert.deepEqual([o.total, o.walletUsed, o.payment.method, o.payment.status, o.status], [1000, 300, "razorpay", "pending", "placed"]);
  assert.equal(rz.orders[0].amount, 700 * 100);
  assert.equal(r.body.razorpay.amount, 700 * 100);
  assert.equal(st.wallet, 0);
});
test("'use wallet' + COD: the COD limit applies to what is left to pay, not the full total", async () => {
  reset(3000);
  price = 2000; // 2 × ₹2000 = ₹4000
  const S = require("../utils/settings");
  const cur = await S.getSettings();
  const keep = cur.codMax;
  cur.codMax = 1000; // getSettings() returns the cached object, so this lowers the limit for the test
  const big = body({ paymentMethod: "cod", useWallet: true });
  const ok = await place(big); // wallet ₹3000 → ₹1000 left → within the ₹1000 COD limit
  assert.equal(ok.err, null);
  assert.deepEqual([ok.body.order.total, ok.body.order.walletUsed, ok.body.order.payment.method], [4000, 3000, "cod"]);
  reset(0); // ₹4000 left to pay > ₹1000 limit
  assert.match((await place(big)).err.message, /Cash on Delivery is available up to/);
  cur.codMax = keep; price = 500;
});
test("'use wallet' with a balance bigger than the order: the order is fully paid, only the total is taken", async () => {
  reset(5000);
  const r = await place(body({ paymentMethod: "cod", useWallet: true }));
  assert.deepEqual([r.body.order.walletUsed, r.body.order.payment.method, r.body.order.status], [1000, "wallet", "confirmed"]);
  assert.equal(st.wallet, 4000);
});
test("wallet-only payment with too little balance → 409, nothing taken, stock untouched", async () => {
  reset(400);
  const r = await place(body({ paymentMethod: "wallet" }));
  assert.equal(r.err.statusCode, 409);
  assert.match(r.err.message, /not enough/);
  assert.equal(st.wallet, 400);
  assert.equal(stock.v1, 10);
  assert.equal(FakeOrder.saved.length, 0);
});
test("wallet needs a logged-in customer", async () => {
  reset(0);
  const r = await run(ctl.placeOrder, { body: body({ paymentMethod: "wallet" }), user: undefined });
  assert.equal(r.err.statusCode, 401);
});
test("balance spent in another tab meanwhile → 409 and the stock is put back", async () => {
  reset(1000);
  const user = mkUser(); // thinks ₹1000…
  st.wallet = 100; // …but only ₹100 is really left
  const r = await place(body({ paymentMethod: "wallet" }), user);
  assert.equal(r.err.statusCode, 409);
  assert.match(r.err.message, /balance changed/);
  assert.equal(st.wallet, 100);
  assert.equal(stock.v1, 10);
  assert.equal(ledger.length, 0);
});
test("saving the order fails after the wallet was charged → wallet and stock are given back", async () => {
  reset(1200);
  failSave = true;
  const r = await place(body({ paymentMethod: "wallet" }));
  assert.match(r.err.message, /db down/);
  assert.equal(st.wallet, 1200);
  assert.equal(stock.v1, 10);
  assert.equal(ledger.length, 0);
});

// ── cancellation ──
const wOrder = (o = {}) => {
  const ord = new FakeOrder({
    user: "u1", total: 1000, walletUsed: 1000, walletRefunded: 0, candyUsed: 0, stockRestored: false, status: "confirmed", timeline: [],
    items: [{ product: "p1", variantId: "v1", qty: 2 }],
    payment: { method: "wallet", status: "paid" },
    customer: { name: "M", phone: "9811122233" },
    ...o,
  });
  return ord;
};
test("cancel a Shyfly Pay order: the whole amount goes back to the wallet, once", async () => {
  reset(0);
  const o = wOrder();
  await ctl.cancelAndRestock(o, "Cancelled by customer");
  assert.equal(st.wallet, 1000);
  assert.deepEqual([o.status, o.payment.status, o.walletRefunded, o.payment.refundedAmount], ["cancelled", "refunded", 1000, 1000]);
  assert.equal(ledger[0].type, "refund");
  assert.equal(rz.refunds.length, 0);
  await ctl.cancelAndRestock(o, "again"); // double call must not pay twice
  assert.equal(st.wallet, 1000);
});
test("cancel a part-wallet + Razorpay order: wallet part → wallet, only the online part → Razorpay", async () => {
  reset(0);
  const o = wOrder({ walletUsed: 300, payment: { method: "razorpay", status: "paid", razorpayPaymentId: "pay_1" } });
  await ctl.cancelAndRestock(o, "Cancelled by customer");
  assert.equal(st.wallet, 300);
  assert.equal(rz.refunds.length, 1);
  assert.equal(rz.refunds[0].amount, 700 * 100);
  assert.deepEqual([o.payment.status, o.payment.refundedAmount], ["refunded", 1000]);
});
test("cancel an unpaid part-wallet order (payment never completed): wallet part comes back, nothing to refund online", async () => {
  reset(0);
  const o = wOrder({ walletUsed: 300, status: "placed", payment: { method: "razorpay", status: "pending" } });
  await ctl.cancelAndRestock(o, "Payment not completed in time");
  assert.equal(st.wallet, 300);
  assert.equal(o.payment.status, "refunded");
  assert.equal(rz.refunds.length, 0);
});
test("Razorpay refund fails → online part stays 'refund_pending' for the admin, wallet part is already back", async () => {
  reset(0);
  rz.failRefund = true;
  const o = wOrder({ walletUsed: 300, payment: { method: "razorpay", status: "paid", razorpayPaymentId: "pay_1" } });
  await ctl.cancelAndRestock(o, "Cancelled by customer");
  assert.equal(st.wallet, 300);
  assert.equal(o.payment.status, "refund_pending");
});
test("refundWalletPart: guest orders (no user) and already-refunded orders do nothing", async () => {
  reset(0);
  assert.equal(await ctl.refundWalletPart(wOrder({ user: undefined }), "x"), 0);
  assert.equal(await ctl.refundWalletPart(wOrder({ walletRefunded: 1000 }), "x"), 0);
  assert.equal(st.wallet, 0);
});
test("publicOrder exposes walletUsed", () => {
  assert.equal(ctl.publicOrder({ ...wOrder(), address: {}, customer: {}, payment: { method: "wallet" } }).walletUsed, 1000);
});
