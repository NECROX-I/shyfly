// End-to-end check of the admin features against a REAL MongoDB (local or a throw-away Atlas database).
//   SMOKE_MONGO_URI="mongodb://127.0.0.1:27017/shyfly_smoke" npm run smoke:admin
// Safety: it refuses to run unless the database name contains "smoke" or "test", and it only creates records
// whose email/slug start with "smoke-" and deletes them again at the end. Never point it at the live database.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const mongoose = require("mongoose");

const uri = process.env.SMOKE_MONGO_URI;
if (!uri) { console.error('Set SMOKE_MONGO_URI to a throw-away database, e.g. mongodb://127.0.0.1:27017/shyfly_smoke'); process.exit(1); }
process.env.JWT_SECRET = process.env.JWT_SECRET || "smoke-secret-smoke-secret-123456";
process.env.NODE_ENV = "test";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "  ✅" : "  ❌"} ${name}${cond ? "" : "  " + extra}`); };

(async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const dbName = mongoose.connection.name;
  if (!/smoke|test/i.test(dbName)) { console.error(`Refusing to run on database "${dbName}" — its name must contain "smoke" or "test".`); process.exit(1); }
  console.log(`Running on database "${dbName}"`);

  const app = require("../server");
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, url, token, body) => {
    const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (_) {}
    return { s: r.status, ...j };
  };
  const User = require("../models/User"), Product = require("../models/Product"), Category = require("../models/Category");
  const Order = require("../models/Order"), Review = require("../models/Review"), Coupon = require("../models/Coupon"), Candy = require("../models/CandyTransaction");
  const AuditLog = require("../models/AuditLog"), Settings = require("../models/Settings");
  const stamp = Date.now();
  const made = { users: [], orders: [] };
  let cat, prod, coupon, prevSettings;

  try {
    // ── set-up: an admin, a category and a product with 5 in stock ──
    const adminUser = await User.create({ name: "Smoke Admin", email: `smoke-admin-${stamp}@example.com`, password: "SmokeAdmin#1", role: "admin" });
    made.users.push(adminUser._id);
    const A = (await call("POST", "/auth/login", null, { email: adminUser.email, password: "SmokeAdmin#1" })).token;
    ok("admin can log in", !!A);
    cat = await Category.create({ name: `Smoke cat ${stamp}`, slug: `smoke-cat-${stamp}` });
    prod = await Product.create({ name: `Smoke product ${stamp}`, slug: `smoke-prod-${stamp}`, category: cat._id, price: 600, mrp: 800, images: [{ url: "https://example.com/x.jpg", publicId: "x" }], variants: [{ size: "M", color: "Red", stock: 5 }] });
    const vid = prod.variants[0]._id;
    prevSettings = await Settings.findOne({ key: "main" }).lean();

    // ── customer signs up (welcome candies), admin sees them ──
    const email = `smoke-c1-${stamp}@example.com`;
    const reg = await call("POST", "/auth/register", null, { name: "Smoke Customer", email, phone: "9876500001", password: "Customer#123" });
    ok("customer registers", reg.s === 201 || reg.s === 200, JSON.stringify(reg).slice(0, 120));
    const C = reg.token; const cid = reg.user?._id; made.users.push(cid);
    const list = await call("GET", `/admin/customers?q=${encodeURIComponent(email)}`, A);
    ok("customers list finds them (search + paging fields)", list.customers?.length === 1 && list.total === 1 && list.pages === 1);
    const det = await call("GET", `/admin/customers/${cid}`, A);
    ok("customer detail has ledger with the welcome bonus", det.ledger?.some((t) => t.type === "signup"), JSON.stringify(det.ledger));

    // ── candies: give, take more than they have (clamped at 0) ──
    const bal0 = det.customer.candies;
    const g = await call("POST", `/admin/customers/${cid}/candies`, A, { amount: 50, reason: "smoke" });
    ok("give +50 candies", g.balance === bal0 + 50, JSON.stringify(g));
    const t = await call("POST", `/admin/customers/${cid}/candies`, A, { amount: -100000, reason: "smoke" });
    ok("taking too many stops at 0", t.balance === 0 && t.applied === -(bal0 + 50), JSON.stringify(t));
    ok("admin rows in candy ledger", (await Candy.countDocuments({ user: cid, type: "admin" })) === 2);

    // ── candy rules from settings ──
    await call("PUT", "/admin/settings", A, { candySignupBonus: 123 });
    const reg2 = await call("POST", "/auth/register", null, { name: "Smoke Two", email: `smoke-c2-${stamp}@example.com`, phone: "9876500002", password: "Customer#123" });
    made.users.push(reg2.user?._id);
    ok("new signup gets the bonus set in admin (123)", reg2.user?.candies === 123, String(reg2.user?.candies));

    // ── block / sessions ──
    ok("customer token works", (await call("GET", "/auth/me", C)).s === 200);
    await call("PUT", `/admin/customers/${cid}`, A, { isActive: false });
    ok("blocked customer is signed out", (await call("GET", "/auth/me", C)).s === 401);
    await call("PUT", `/admin/customers/${cid}`, A, { isActive: true });
    ok("old token stays dead after unblock (tokenVersion)", (await call("GET", "/auth/me", C)).s === 401);
    const relog = await call("POST", "/auth/login", null, { email, password: "Customer#123" });
    ok("customer can log in again", !!relog.token);
    const dupe = await call("PUT", `/admin/customers/${cid}`, A, { email: adminUser.email });
    ok("duplicate email rejected", dupe.s === 400);

    // ── reviews + moderation ──
    const rv = await call("POST", `/products/${prod._id}/reviews`, relog.token, { rating: 5, title: "Nice", comment: "smoke review" });
    ok("review posted, rating 5.0", rv.rating?.count === 1 && rv.rating?.avg === 5, JSON.stringify(rv));
    const rid = (await call("GET", `/admin/reviews?product=${prod._id}`, A)).reviews?.[0]?._id;
    await call("PUT", `/admin/reviews/${rid}`, A, { isHidden: true });
    ok("hidden review is gone from the store and rating", (await call("GET", `/products/${prod._id}/reviews`)).reviews?.length === 0 && (await Product.findById(prod._id)).rating.count === 0);
    await call("PUT", `/admin/reviews/${rid}`, A, { isHidden: false });
    ok("unhiding brings the rating back", (await Product.findById(prod._id)).rating.count === 1);

    // ── manual order, stock, status guard ──
    const addr = { line1: "1 Smoke Rd", city: "Kolkata", state: "WB", pincode: "700001" };
    const mo = await call("POST", "/admin/orders", A, { customer: { name: "Smoke Customer", phone: "9876500001" }, address: addr, userId: cid, items: [{ productId: prod._id, variantId: vid, qty: 2 }], paymentMethod: "cod", notify: false });
    ok("manual order created (₹1200 + shipping)", mo.s === 201 && mo.order?.subtotal === 1200, JSON.stringify(mo).slice(0, 160));
    const oid = mo.order?._id; made.orders.push(oid);
    ok("stock reserved (5 → 3)", (await Product.findById(prod._id)).variants[0].stock === 3);
    ok("placed → shipped allowed", (await call("PUT", `/admin/orders/${oid}`, A, { status: "shipped", notify: false })).s === 200);
    ok("shipped → packed needs force", (await call("PUT", `/admin/orders/${oid}`, A, { status: "packed", notify: false })).s === 400);
    ok("…and works with force", (await call("PUT", `/admin/orders/${oid}`, A, { status: "packed", force: true, notify: false })).s === 200);
    const ed = await call("PUT", `/admin/orders/${oid}`, A, { address: { pincode: "700002" }, notify: false });
    ok("address edit saved + timeline note", ed.order?.address?.pincode === "700002" && ed.order?.timeline?.some((x) => /edited by store/.test(x.note || "")));

    // ── coupon rules need the customer's order history ──
    coupon = await Coupon.create({ code: `SMK${String(stamp).slice(-6)}`, type: "flat", value: 50, firstOrderOnly: true });
    const v1 = await call("POST", "/store/coupons/validate", relog.token, { code: coupon.code, subtotal: 1000 });
    ok("first-order-only coupon: refused (they already have an order)", v1.s === 400 && /first order/.test(v1.message || ""), JSON.stringify(v1));
    const v2 = await call("POST", "/store/coupons/validate", reg2.token, { code: coupon.code, subtotal: 1000 });
    ok("…but fine for a customer with no orders", v2.s === 200, JSON.stringify(v2));

    // ── cancel puts stock back; final states are final ──
    ok("cancel works", (await call("PUT", `/admin/orders/${oid}`, A, { status: "cancelled", notify: false })).s === 200);
    ok("stock back to 5", (await Product.findById(prod._id)).variants[0].stock === 5);
    ok("cancelled order can't be reopened", (await call("PUT", `/admin/orders/${oid}`, A, { status: "shipped", force: true })).s === 400);

    // ── dashboard, audit log, backup, delete ──
    const st = await call("GET", "/admin/stats", A);
    ok("stats: collected + pending + candies", typeof st.totals?.revenue === "number" && typeof st.totals?.pendingRevenue === "number" && typeof st.totals?.candiesInCirculation === "number");
    await new Promise((r) => setTimeout(r, 400)); // audit rows are written just after the response
    const au = await call("GET", "/admin/audit?entity=customers", A);
    ok("audit log has the customer changes (and no passwords)", au.logs?.length >= 3 && !JSON.stringify(au.logs).includes("Customer#123"));
    const bk = await fetch(base + "/admin/backup", { headers: { Authorization: `Bearer ${A}` } }).then((r) => r.json());
    ok("backup includes reviews, candytransactions, returnrequests", ["reviews", "candytransactions", "returnrequests", "contactmessages"].every((k) => Array.isArray(bk[k])));
    ok("backup has no password hashes", !JSON.stringify(bk.users).includes("$2"));
    const del = await call("DELETE", `/admin/customers/${cid}`, A);
    ok("customer with orders is anonymised (not erased)", del.mode === "anonymised" && (await User.findById(cid)).email.endsWith("@deleted.invalid"));
    const del2 = await call("DELETE", `/admin/customers/${reg2.user._id}`, A);
    ok("customer without orders is deleted", del2.mode === "deleted" && !(await User.findById(reg2.user._id)));
  } catch (e) {
    fail++; console.log("  ❌ crashed:", e.message);
  } finally {
    // put things back
    await Order.deleteMany({ _id: { $in: made.orders } });
    await User.deleteMany({ _id: { $in: made.users.filter(Boolean) } });
    await Candy.deleteMany({ user: { $in: made.users.filter(Boolean) } });
    await Review.deleteMany({ user: { $in: made.users.filter(Boolean) } });
    if (prod) await Product.deleteOne({ _id: prod._id });
    if (cat) await Category.deleteOne({ _id: cat._id });
    if (coupon) await Coupon.deleteOne({ _id: coupon._id });
    await AuditLog.deleteMany({ adminEmail: new RegExp(`^smoke-admin-${stamp}`) });
    if (prevSettings) await Settings.replaceOne({ key: "main" }, prevSettings); else await Settings.deleteOne({ key: "main" });
    server.close();
    await mongoose.disconnect();
    console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });
