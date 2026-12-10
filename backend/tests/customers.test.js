const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q, run } = require("./helpers");

let doc = null; // the user findOne returns
let emailTaken = false;
const calls = { userUpdate: [], reviewUpdate: [], reviewDelete: 0, candyDelete: 0, walletDelete: 0, userDelete: 0, recompute: [], find: [], adjust: [], wadjust: [] };
let hasOrders = false;
stub("models/User", {
  findOne: () => q(doc),
  findById: () => q(doc),
  exists: async () => emailTaken,
  updateOne: async (...a) => calls.userUpdate.push(a),
  deleteOne: async () => calls.userDelete++,
  find: (m) => { calls.find.push(m); return q([{ _id: "c1", name: "Asha", toObject() { return { _id: "c1", name: "Asha" }; } }]); },
  countDocuments: async () => 60,
  aggregate: async () => [{ n: 60, candies: 1234 }],
});
stub("models/Order", { exists: async () => hasOrders, aggregate: async () => [{ _id: "c1", orders: 2, spent: 900, last: new Date() }], find: () => q([]) });
stub("models/Review", {
  find: () => q([{ product: "p1" }, { product: "p1" }, { product: "p2" }]),
  updateMany: async (...a) => calls.reviewUpdate.push(a),
  deleteMany: async () => calls.reviewDelete++,
  countDocuments: async () => 0,
});
stub("models/CandyTransaction", { deleteMany: async () => calls.candyDelete++, find: () => q([]) });
stub("models/WalletTransaction", { deleteMany: async () => calls.walletDelete++, find: () => q([]) });
stub("utils/wallet", { adjust: async (...a) => { calls.wadjust.push(a); return a[1] < -50 ? { balance: 0, applied: 0 } : { balance: 100 + a[1], applied: a[1] }; } });
stub("utils/reviews", { recompute: async (p) => calls.recompute.push(String(p)) });
stub("utils/candy", { adjust: async (...a) => { calls.adjust.push(a); return a[1] < -50 ? { balance: 0, applied: 0 } : { balance: 100 + a[1], applied: a[1] }; } });
stub("utils/email", { sendPasswordReset: async () => false });
const c = require("../controllers/adminCustomersController");

const mkUser = (o = {}) => ({
  _id: "c1", name: "Asha", email: "asha@x.in", phone: "9876543210", isActive: true, tokenVersion: 0, role: "customer", saved: 0,
  async save() { this.saved++; },
  toObject() { return { ...this, save: undefined, toObject: undefined }; },
  ...o,
});
const put = (body) => run(c.update, { params: { id: "c1" }, body });

test("list: registered customers with search, blocked filter, paging", async () => {
  const r = await run(c.list, { query: { q: "asha", status: "blocked", page: "2" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 60);
  assert.equal(r.body.pages, 3);
  assert.equal(r.body.customers[0].orders, 2);
  assert.equal(r.body.customers[0].spent, 900);
  assert.equal(r.body.summary.candiesInCirculation, 1234);
  const m = calls.find.at(-1);
  assert.equal(m.role, "customer");
  assert.equal(m.isActive, false);
  assert.equal(m.$or.length, 4);
});

test("update: unknown customer → 404", async () => {
  doc = null;
  assert.equal((await put({ name: "X" })).err.statusCode, 404);
});
test("update: email already used by someone else → 400, nothing saved", async () => {
  doc = mkUser();
  emailTaken = true;
  const r = await put({ email: "other@x.in" });
  assert.equal(r.err.statusCode, 400);
  assert.match(r.err.message, /another account/);
  assert.equal(doc.saved, 0);
  emailTaken = false;
});
test("update: bad phone / short password rejected", async () => {
  doc = mkUser();
  assert.match((await put({ phone: "12345" })).err.message, /10-digit/);
  assert.match((await put({ password: "short" })).err.message, /8 characters/);
  assert.equal(doc.saved, 0);
});
test("update: blocking signs the customer out everywhere", async () => {
  doc = mkUser();
  const r = await put({ isActive: false });
  assert.equal(r.err, null);
  assert.equal(doc.isActive, false);
  assert.equal(doc.tokenVersion, 1);
  assert.equal(doc.saved, 1);
  assert.match(r.res.locals.audit, /blocked/);
});
test("update: password reset sets it and bumps tokenVersion; result never contains the password", async () => {
  doc = mkUser();
  const r = await put({ password: "newpass123" });
  assert.equal(doc.password, "newpass123"); // hashed by the model's pre-save hook
  assert.equal(doc.tokenVersion, 1);
  assert.equal("password" in r.body.customer, false);
});
test("update: logoutAll only bumps tokenVersion; note is saved", async () => {
  doc = mkUser();
  await put({ logoutAll: true, adminNote: "VIP" });
  assert.equal(doc.tokenVersion, 1);
  assert.equal(doc.adminNote, "VIP");
});

test("candies: needs a non-zero amount, capped, passes reason through", async () => {
  doc = mkUser();
  const call = (body) => run(c.adjustCandies, { params: { id: "c1" }, body });
  assert.equal((await call({ amount: 0 })).err.statusCode, 400);
  assert.equal((await call({ amount: 1e9 })).err.statusCode, 400);
  const ok = await call({ amount: 25, reason: "Festival gift" });
  assert.equal(ok.body.applied, 25);
  assert.equal(calls.adjust.at(-1)[2], "Store: Festival gift");
  assert.match((await call({ amount: -100 })).err.message, /no candies to take/); // wallet already empty
});

test("delete: customer with orders is anonymised, orders stay", async () => {
  doc = mkUser();
  hasOrders = true;
  const r = await run(c.remove, { params: { id: "c1" } });
  assert.equal(r.body.mode, "anonymised");
  const [filter, upd] = calls.userUpdate.at(-1);
  assert.equal(upd.$set.name, "Deleted customer");
  assert.match(upd.$set.email, /^deleted-c1@deleted\.invalid$/);
  assert.equal(upd.$set.isActive, false);
  assert.deepEqual(upd.$set.addresses, []);
  assert.equal(upd.$inc.tokenVersion, 1);
  assert.equal(calls.userDelete, 0);
  assert.equal(calls.reviewUpdate.length, 1);
});
test("delete: customer without orders is removed and their products' ratings recomputed once each", async () => {
  doc = mkUser();
  hasOrders = false;
  const r = await run(c.remove, { params: { id: "c1" } });
  assert.equal(r.body.mode, "deleted");
  assert.equal(calls.userDelete, 1);
  assert.deepEqual(calls.recompute.sort(), ["p1", "p2"]);
});

test("wallet: add / deduct Shyfly Pay with reason, capped, empty wallet can't go lower", async () => {
  doc = mkUser();
  const call = (body) => run(c.adjustWallet, { params: { id: "c1" }, body });
  assert.equal((await call({ amount: 0 })).err.statusCode, 400);
  assert.equal((await call({ amount: 1e9 })).err.statusCode, 400);
  const ok = await call({ amount: 250, reason: "Goodwill" });
  assert.equal(ok.body.applied, 250);
  assert.equal(calls.wadjust.at(-1)[2], "Store: Goodwill");
  assert.match(ok.res.locals.audit, /\+₹250 Shyfly Pay \(Goodwill\) → balance ₹350/);
  assert.match((await call({ amount: -100 })).err.message, /wallet is empty/);
});
test("delete: a customer who still holds Shyfly Pay money can't be deleted", async () => {
  doc = mkUser({ wallet: 120 });
  const r = await run(c.remove, { params: { id: "c1" } });
  assert.equal(r.err.statusCode, 400);
  assert.match(r.err.message, /₹120 in Shyfly Pay/);
});
test("delete: anonymising keeps the wallet history (money records), hard delete removes it", async () => {
  doc = mkUser(); hasOrders = true; calls.walletDelete = 0;
  await run(c.remove, { params: { id: "c1" } });
  assert.equal(calls.walletDelete, 0);
  doc = mkUser(); hasOrders = false;
  await run(c.remove, { params: { id: "c1" } });
  assert.equal(calls.walletDelete, 1);
});
