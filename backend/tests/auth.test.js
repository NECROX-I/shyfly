const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q, run } = require("./helpers");
const jwt = require("jsonwebtoken");

let dbUser;
stub("models/User", { findById: () => q(dbUser) });
const { protect, adminOnly } = require("../middleware/auth");

const tok = (p) => jwt.sign(p, process.env.JWT_SECRET, { expiresIn: "1h" });
const call = (token) => run(protect, { headers: { authorization: `Bearer ${token}` } });

test("token with matching tokenVersion works; old tokens (no tv) work while version is 0", async () => {
  dbUser = { _id: "u1", isActive: true, tokenVersion: 0 };
  assert.equal((await call(tok({ id: "u1" }))).next, true); // issued before tokenVersion existed
  assert.equal((await call(tok({ id: "u1", tv: 0 }))).next, true);
});
test("bumping tokenVersion signs the old token out", async () => {
  dbUser = { _id: "u1", isActive: true, tokenVersion: 2 };
  const r = await call(tok({ id: "u1", tv: 1 }));
  assert.equal(r.status, 401);
  assert.equal((await call(tok({ id: "u1" }))).status, 401); // old token without tv
  assert.equal((await call(tok({ id: "u1", tv: 2 }))).next, true);
});
test("blocked user is signed out; bad token is 401", async () => {
  dbUser = { _id: "u1", isActive: false, tokenVersion: 0 };
  assert.equal((await call(tok({ id: "u1", tv: 0 }))).status, 401);
  assert.equal((await call("garbage")).status, 401);
});
test("adminOnly checks the live role", async () => {
  assert.equal((await run(adminOnly, { user: { role: "customer" } })).status, 403);
  assert.equal((await run(adminOnly, { user: { role: "admin" } })).next, true);
});
