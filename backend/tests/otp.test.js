const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { stub, run } = require("./helpers");

// ── fakes ──
const rows = new Map();
stub("models/OtpCode", {
  findOne: async ({ phone }) => rows.get(phone) || null,
  findOneAndUpdate: async (f, upd) => {
    const cur = rows.get(f.phone);
    if (upd.$inc) { if (!cur) return null; cur.attempts += upd.$inc.attempts; return cur; }
    const row = { ...(cur || {}), ...upd };
    rows.set(f.phone, row);
    return row;
  },
  deleteOne: async ({ phone }) => { rows.delete(phone); },
});
const users = [];
stub("models/User", {
  findOne: async (f) => users.find((u) => (f.phone ? u.phone === f.phone : f.email ? u.email === f.email : f.referralCode ? u.referralCode === f.referralCode && u.isActive : false)) || null,
  create: async (d) => { const u = { _id: `u${users.length + 1}`, isActive: true, ...d }; users.push(u); return u; },
  findById: async (id) => users.find((u) => u._id === id) || null,
});
const sent = [];
const smsState = { enabled: true, dev: false, fail: false };
stub("utils/sms", {
  enabled: () => smsState.enabled,
  isDev: () => smsState.dev,
  sendOtp: async (phone, code) => { if (smsState.fail) throw new Error("provider down"); sent.push({ phone, code }); },
});
const welcomes = [];
stub("utils/candy", { ensureReferralCode: async () => "SHYX" });
stub("controllers/authController", {
  sign: (u) => `token-${u._id}`,
  publicUser: (u) => ({ _id: u._id, phone: u.phone, email: u.email }),
  welcome: async (u, ref) => { welcomes.push([u._id, ref?._id || null]); return ref ? 100 : 200; },
});
const otp = require("../controllers/otpController");

const send = (phone) => run(otp.send, { body: { phone } });
const verify = (phone, code) => run(otp.verify, { body: { phone, code } });
const reset = () => { rows.clear(); users.length = 0; sent.length = 0; welcomes.length = 0; Object.assign(smsState, { enabled: true, dev: false, fail: false }); };

test("send: refuses when no SMS provider is set up, and for junk numbers", async () => {
  reset(); smsState.enabled = false;
  assert.equal((await send("9876543210")).err.statusCode, 503);
  smsState.enabled = true;
  assert.equal((await send("12345")).err.statusCode, 400);
  assert.equal((await send("5876543210")).err.statusCode, 400); // must start 6–9
  assert.equal(sent.length, 0);
});
test("send: stores only a hash, texts a 6-digit code, accepts +91 / spaces", async () => {
  reset();
  const r = await send("+91 98765 43210");
  assert.equal(r.err, null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].phone, "9876543210");
  assert.match(sent[0].code, /^\d{6}$/);
  const row = rows.get("9876543210");
  assert.notEqual(row.codeHash, sent[0].code);
  assert.ok(!JSON.stringify(row).includes(sent[0].code));
  assert.equal(r.body.devOtp, undefined); // never leaked outside dev
});
test("send: dev mode hands the code back for local testing", async () => {
  reset(); smsState.dev = true;
  const r = await send("9876543210");
  assert.equal(r.body.devOtp, sent[0].code);
});
test("send: 30-second cool-down and 5 codes per hour", async () => {
  reset();
  await send("9876543210");
  assert.equal((await send("9876543210")).err.statusCode, 429); // too soon
  for (let i = 0; i < 4; i++) { rows.get("9876543210").sentAt = new Date(Date.now() - 60000); assert.equal((await send("9876543210")).err, null); }
  rows.get("9876543210").sentAt = new Date(Date.now() - 60000);
  const sixth = await send("9876543210");
  assert.equal(sixth.err.statusCode, 429);
  assert.match(sixth.err.message, /in an hour/);
  assert.equal(sent.length, 5);
});
test("send: provider failure → 502 and no cool-down is left behind", async () => {
  reset(); smsState.fail = true;
  const r = await send("9876543210");
  assert.equal(r.err.statusCode, 502);
  assert.equal(rows.has("9876543210"), false);
});

test("verify: wrong code counts down tries, 5th wrong burns the code", async () => {
  reset();
  await send("9876543210");
  const good = sent[0].code;
  const wrong = good === "111111" ? "222222" : "111111";
  for (let left = 4; left >= 1; left--) assert.match((await verify("9876543210", wrong)).err.message, new RegExp(`${left} ${left === 1 ? "try" : "tries"} left`));
  const last = await verify("9876543210", wrong);
  assert.equal(last.err.statusCode, 400);
  assert.equal(rows.has("9876543210"), false);
  assert.match((await verify("9876543210", good)).err.message, /expired/); // even the right code is dead now
});
test("verify: expired code is rejected", async () => {
  reset();
  await send("9876543210");
  rows.get("9876543210").expiresAt = new Date(Date.now() - 1000);
  assert.match((await verify("9876543210", sent[0].code)).err.message, /expired/);
});
test("verify: existing account logs in; the code works only once", async () => {
  reset();
  users.push({ _id: "u1", phone: "9876543210", email: "a@x.in", isActive: true });
  await send("9876543210");
  const r = await verify("9876543210", sent[0].code);
  assert.equal(r.err, null);
  assert.equal(r.body.token, "token-u1");
  assert.equal(r.body.user.phone, "9876543210");
  assert.equal((await verify("9876543210", sent[0].code)).err.statusCode, 400); // replay
});
test("verify: blocked account can't log in even with a valid code", async () => {
  reset();
  users.push({ _id: "u1", phone: "9876543210", email: "a@x.in", isActive: false });
  await send("9876543210");
  assert.equal((await verify("9876543210", sent[0].code)).err.statusCode, 401);
});
test("verify: unknown number → signupToken (not a login token), no account created yet", async () => {
  reset();
  await send("9876543210");
  const r = await verify("9876543210", sent[0].code);
  assert.equal(r.body.newUser, true);
  assert.equal(r.body.token, undefined);
  assert.equal(users.length, 0);
  const d = jwt.verify(r.body.signupToken, process.env.JWT_SECRET);
  assert.equal(d.phone, "9876543210");
  assert.equal(d.purpose, "otp-signup");
});

test("complete: creates the account for the VERIFIED number, welcome bonus, referral honoured", async () => {
  reset();
  users.push({ _id: "ref1", name: "Rita", phone: "9000000001", email: "r@x.in", referralCode: "SHYREF", isActive: true });
  const signupToken = jwt.sign({ phone: "9876543210", purpose: "otp-signup" }, process.env.JWT_SECRET, { expiresIn: "15m" });
  const r = await run(otp.complete, { body: { signupToken, name: "Asha", email: "asha@x.in", referralCode: "shyref", phone: "9111111111" } });
  assert.equal(r.err, null);
  assert.equal(r.status, 201);
  const created = users.find((u) => u.email === "asha@x.in");
  assert.equal(created.phone, "9876543210"); // from the token, never from the body
  assert.equal(created.referredBy, "ref1");
  assert.ok(created.password && created.password.length >= 30); // random, so the field stays valid
  assert.deepEqual(welcomes[0], [created._id, "ref1"]);
  assert.equal(r.body.token, `token-${created._id}`);
});
test("complete: expired / wrong-purpose tokens, taken email, bad referral are rejected", async () => {
  reset();
  const mk = (payload, exp = "15m") => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: exp });
  const body = (t, extra = {}) => ({ signupToken: t, name: "Asha", email: "asha@x.in", ...extra });
  assert.match((await run(otp.complete, { body: body("garbage") })).err.message, /expired/);
  assert.match((await run(otp.complete, { body: body(mk({ id: "u1" })) })).err.message, /expired/); // a normal login token is not a signup token
  assert.match((await run(otp.complete, { body: body(mk({ phone: "9876543210", purpose: "otp-signup" }, "-1s")) })).err.message, /expired/);
  users.push({ _id: "u1", phone: "9000000002", email: "asha@x.in", isActive: true });
  const t = mk({ phone: "9876543210", purpose: "otp-signup" });
  assert.match((await run(otp.complete, { body: body(t) })).err.message, /email already exists/);
  assert.match((await run(otp.complete, { body: body(t, { email: "new@x.in", referralCode: "NOPE" }) })).err.message, /Invalid referral/);
  assert.equal(users.length, 1);
});
