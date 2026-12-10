const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { stub, q, run } = require("./helpers");

// ── fakes: one user's balance, the ledger, the top-up table, Razorpay ──
const st = { wallet: 100 };
const ledger = [];
const topups = [];
const rzCalls = [];
stub("models/User", {
  findById: () => q({ wallet: st.wallet }),
  findByIdAndUpdate: (_id, upd) => { st.wallet += upd.$inc.wallet; return q({ wallet: st.wallet }); },
  findOneAndUpdate: (f, upd) => { if (st.wallet < f.wallet.$gte) return q(null); st.wallet += upd.$inc.wallet; return q({ wallet: st.wallet }); },
  updateOne: async (f, u) => { st.wallet += u.$inc.wallet; },
});
stub("models/WalletTransaction", { create: async (r) => ledger.push(r) });
stub("models/WalletTopup", {
  create: async (d) => { topups.push({ status: "created", ...d }); },
  findOne: async (f) => topups.find((t) => t.razorpayOrderId === f.razorpayOrderId && String(t.user) === String(f.user)) || null,
  findOneAndUpdate: async (f, upd) => {
    const t = topups.find((x) => x.razorpayOrderId === f.razorpayOrderId && x.status === f.status);
    if (!t) return null;
    Object.assign(t, upd.$set);
    return t;
  },
});
stub("models/Settings", { findOne: () => q(null) }); // built-in wallet rules: min ₹100, max ₹10,000
stub("controllers/orderController", {
  rzpEnabled: () => true,
  rzp: () => ({ orders: { create: async (o) => { rzCalls.push(o); return { id: "order_1", amount: o.amount }; }, fetchPayments: async () => ({ items: [] }) } }),
});
process.env.RAZORPAY_KEY_ID = "rzp_test_x";
process.env.RAZORPAY_KEY_SECRET = "secret123";
const wallet = require("../utils/wallet");
const ctl = require("../controllers/walletController");

// ── utils/wallet ──
test("rules: defaults and admin overrides", () => {
  assert.deepEqual(wallet.rulesFrom({}), { topupEnabled: true, minTopup: 100, maxBalance: 10000 });
  assert.deepEqual(wallet.rulesFrom({ walletTopupEnabled: false, walletMinTopup: 50, walletMaxBalance: 5000 }), { topupEnabled: false, minTopup: 50, maxBalance: 5000 });
  assert.equal(wallet.room(3000, { maxBalance: 10000 }), 7000);
  assert.equal(wallet.room(12000, { maxBalance: 10000 }), 0);
});
test("credit writes a ledger row; take only succeeds while the balance covers it", async () => {
  st.wallet = 100; ledger.length = 0;
  assert.equal(await wallet.credit("u1", 50, "refund", "x"), 150);
  assert.equal(ledger[0].balanceAfter, 150);
  assert.equal(await wallet.take("u1", 500), null); // not enough → untouched
  assert.equal(st.wallet, 150);
  assert.equal(await wallet.take("u1", 150), 0);
  assert.equal(await wallet.credit("u1", 0, "refund"), null); // nothing to do
});
test("adjust: + adds, − is clamped to the balance and logs what really moved", async () => {
  st.wallet = 100; ledger.length = 0;
  assert.deepEqual(await wallet.adjust("u1", 40, "gift"), { balance: 140, applied: 40 });
  assert.equal(ledger.at(-1).type, "admin");
  assert.deepEqual(await wallet.adjust("u1", -1000, "clawback"), { balance: 0, applied: -140 });
  assert.equal(ledger.at(-1).amount, -140);
  assert.deepEqual(await wallet.adjust("u1", -5), { balance: 0, applied: 0 });
  assert.equal(await wallet.adjust("u1", 0), null);
});
test("settleTopup credits exactly once", async () => {
  st.wallet = 0; ledger.length = 0; topups.length = 0;
  topups.push({ razorpayOrderId: "order_9", user: "u1", amount: 500, status: "created" });
  const a = await wallet.settleTopup("order_9", "pay_1");
  assert.equal(a.credited, 500);
  assert.equal(st.wallet, 500);
  assert.equal(ledger.at(-1).type, "topup");
  assert.equal(ledger.at(-1).paymentId, "pay_1");
  const b = await wallet.settleTopup("order_9", "pay_1"); // verify call + webhook both arrive
  assert.equal(b.credited, 0);
  assert.equal(st.wallet, 500);
  assert.equal((await wallet.settleTopup("order_unknown", "pay_2")).credited, 0);
});
test("splitRefund: wallet-paid part goes back to the wallet first", () => {
  const o = { walletUsed: 300, walletRefunded: 0 };
  assert.deepEqual(wallet.splitRefund(o, 200), { toWallet: 200, toOriginal: 0 });
  assert.deepEqual(wallet.splitRefund(o, 500), { toWallet: 300, toOriginal: 200 });
  assert.deepEqual(wallet.splitRefund({ walletUsed: 300, walletRefunded: 250 }, 100), { toWallet: 50, toOriginal: 50 });
  assert.deepEqual(wallet.splitRefund({}, 100), { toWallet: 0, toOriginal: 100 }); // no wallet involved
});

// ── POST /wallet/topup ──
const topup = (amount) => run(ctl.topup, { user: { _id: "u1" }, body: { amount } });
test("topup: validates whole rupees, minimum and the wallet limit", async () => {
  st.wallet = 9800;
  assert.match((await topup(50.5)).err.message, /whole-rupee/);
  assert.match((await topup(50)).err.message, /minimum.*₹100/);
  assert.match((await topup(500)).err.message, /at most ₹200/);
  st.wallet = 10000;
  assert.match((await topup(100)).err.message, /wallet is full/);
});
test("topup: creates a Razorpay order for amount × 100 and remembers it", async () => {
  st.wallet = 0; topups.length = 0; rzCalls.length = 0;
  const r = await topup(500);
  assert.equal(r.err, null);
  assert.equal(r.status, 201);
  assert.equal(rzCalls[0].amount, 50000);
  assert.equal(rzCalls[0].notes.type, "wallet_topup");
  assert.equal(r.body.razorpay.orderId, "order_1");
  assert.equal(topups[0].amount, 500);
  assert.equal(st.wallet, 0); // nothing credited until it is paid
});

// ── POST /wallet/topup/verify ──
const sig = (o, p) => crypto.createHmac("sha256", "secret123").update(`${o}|${p}`).digest("hex");
const verify = (body, uid = "u1") => run(ctl.verify, { user: { _id: uid }, body });
test("verify: bad signature rejected, nothing credited", async () => {
  st.wallet = 0; topups.length = 0;
  topups.push({ razorpayOrderId: "order_1", user: "u1", amount: 500, status: "created" });
  const r = await verify({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "nope" });
  assert.equal(r.err.statusCode, 400);
  assert.equal(st.wallet, 0);
});
test("verify: good signature credits once; someone else's top-up is a 404", async () => {
  const body = { razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: sig("order_1", "pay_1") };
  assert.equal((await verify(body, "intruder")).err.statusCode, 404);
  assert.equal(st.wallet, 0);
  const r = await verify(body);
  assert.equal(r.err, null);
  assert.equal(r.body.credited, 500);
  assert.equal(st.wallet, 500);
  const again = await verify(body); // double submit
  assert.equal(again.body.credited, 0);
  assert.equal(st.wallet, 500);
});
