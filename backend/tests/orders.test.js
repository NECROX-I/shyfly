const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q, run } = require("./helpers");

const productCalls = [];
let failReserve = false;
let products = [];
const mail = { sent: [], sendStatusUpdate: async (o) => mail.sent.push(o.status), notifyTo: async () => "" };
stub("utils/email", mail);
stub("utils/notify", { orderPlaced: async () => {} });
stub("models/Settings", { findOne: () => q(null) }); // → built-in defaults: free shipping ≥ ₹999, fee ₹79
stub("models/Product", {
  find: () => q(products),
  updateOne: async (f, u) => { productCalls.push(u); return { modifiedCount: failReserve ? 0 : 1 }; },
  countDocuments: async () => 0,
  aggregate: async () => [],
});
class FakeOrder {
  constructor(d) { Object.assign(this, d); this.orderNumber = "SHY-T1"; }
  async save() { if (FakeOrder.failSave) throw new Error("db down"); FakeOrder.saved.push(this); }
}
FakeOrder.STATUSES = ["placed", "confirmed", "packed", "shipped", "out_for_delivery", "delivered", "cancelled", "returned"];
FakeOrder.saved = [];
FakeOrder.findById = async () => FakeOrder.byId;
stub("models/Order", FakeOrder);
stub("models/User", { findOne: () => q({ _id: "u9" }) });
const ctl = require("../controllers/adminController");

const mkOrder = (o = {}) => {
  const ord = {
    _id: "o1", orderNumber: "SHY-1", status: "placed", total: 1000, candyUsed: 0, stockRestored: false, saves: 0, timeline: [],
    items: [{ product: "p1", variantId: "v1", qty: 1 }],
    customer: { name: "A", phone: "9876543210", email: "" },
    address: { line1: "12 Rd", city: "Kolkata", state: "WB", pincode: "700001" },
    payment: { method: "cod", status: "pending" },
    async save() { this.saves++; },
    ...o,
  };
  FakeOrder.byId = ord;
  return ord;
};
const upd = (body) => run(ctl.updateOrder, { params: { id: "o1" }, body });

test("updateOrder: forward move works; COD marked paid on delivery; customer emailed", async () => {
  const o = mkOrder();
  const r = await upd({ status: "delivered" });
  assert.equal(r.err, null);
  assert.equal(o.status, "delivered");
  assert.equal(o.payment.status, "paid");
  assert.equal(o.saves, 1);
  assert.deepEqual(mail.sent.at(-1), "delivered");
  assert.match(r.res.locals.audit, /placed → delivered/);
});
test("updateOrder: cancelled orders can't be reopened, and nothing else is applied", async () => {
  const o = mkOrder({ status: "cancelled" });
  const r = await upd({ status: "shipped", courier: "BlueDart" });
  assert.equal(r.err.statusCode, 400);
  assert.match(r.err.message, /reopened/);
  assert.equal(o.saves, 0);
  assert.equal(o.courier, undefined);
});
test("updateOrder: going back needs force, and is noted in the timeline", async () => {
  const o = mkOrder({ status: "delivered" });
  assert.match((await upd({ status: "packed" })).err.message, /force/);
  assert.equal(o.status, "delivered");
  const r = await upd({ status: "packed", force: true });
  assert.equal(r.err, null);
  assert.equal(o.status, "packed");
  assert.equal(o.timeline.at(-1).note, "Status corrected by store");
});
test("updateOrder: delivered orders can't be cancelled (use Returns)", async () => {
  mkOrder({ status: "delivered" });
  assert.match((await upd({ status: "cancelled", force: true })).err.message, /Returns/);
});
test("updateOrder: cancel puts stock back and fails the unpaid payment", async () => {
  const o = mkOrder({ status: "confirmed" });
  productCalls.length = 0;
  const r = await upd({ status: "cancelled", note: "Customer asked" });
  assert.equal(r.err, null);
  assert.equal(o.status, "cancelled");
  assert.equal(o.stockRestored, true);
  assert.equal(o.payment.status, "failed");
  assert.equal(productCalls[0].$inc["variants.$[v].stock"], 1);
});
test("updateOrder: edit delivery details with validation + timeline note", async () => {
  const o = mkOrder({ status: "shipped" });
  assert.match((await upd({ address: { pincode: "12" } })).err.message, /6-digit/);
  assert.match((await upd({ customer: { phone: "123" } })).err.message, /10-digit/);
  assert.match((await upd({ address: { city: "" } })).err.message, /empty/);
  assert.equal(o.saves, 0);
  const r = await upd({ customer: { phone: "98765 11111" }, address: { pincode: "400001", city: "Mumbai" } });
  assert.equal(r.err, null);
  assert.equal(o.customer.phone, "9876511111");
  assert.equal(o.address.pincode, "400001");
  assert.match(o.timeline.at(-1).note, /edited by store \(phone, city, pincode\)/);
});
test("updateOrder: cancelled order's details are locked", async () => {
  mkOrder({ status: "cancelled" });
  assert.match((await upd({ address: { city: "X" } })).err.message, /cancelled/);
});

// ── manual (phone / WhatsApp) order ──
const variants = [{ _id: "v1", size: "M", color: "Red", stock: 5 }];
variants.id = (id) => variants.find((v) => String(v._id) === String(id));
const mkProducts = () => (products = [{ _id: "p1", name: "Jhumka", slug: "jhumka", price: 500, images: [{ url: "u" }], variants }]);
const body = (o = {}) => ({
  customer: { name: "Meera", phone: "9811122233" },
  address: { line1: "5 MG Road", city: "Pune", state: "MH", pincode: "411001" },
  items: [{ productId: "p1", variantId: "v1", qty: 2 }],
  ...o,
});
const create = (b) => run(ctl.createOrder, { body: b });

test("createOrder: validates customer, address, items", async () => {
  mkProducts();
  assert.match((await create(body({ customer: { name: "", phone: "9811122233" } }))).err.message, /name/);
  assert.match((await create(body({ customer: { name: "M", phone: "123" } }))).err.message, /10-digit/);
  assert.match((await create(body({ address: { line1: "x", city: "y", state: "z", pincode: "1" } }))).err.message, /6-digit/);
  assert.match((await create(body({ items: [] }))).err.message, /at least one item/);
  assert.equal(FakeOrder.saved.length, 0);
});
test("createOrder: totals, shipping rule, stock reserved, COD starts as 'placed'", async () => {
  mkProducts();
  productCalls.length = 0;
  const r = await create(body({ discount: 100 })); // 2×500 − 100 = 900 < ₹999 → +₹79 shipping
  assert.equal(r.err, null);
  assert.equal(r.status, 201);
  const o = r.body.order;
  assert.deepEqual([o.subtotal, o.discount, o.shipping, o.total], [1000, 100, 79, 979]);
  assert.equal(o.status, "placed");
  assert.equal(o.payment.method, "cod");
  assert.equal(o.createdBy, "admin1");
  assert.equal(productCalls[0].$inc["variants.$.stock"], -2);
  assert.match(o.timeline[0].note, /entered by Admin/);
});
test("createOrder: free shipping above the limit; paid direct payment → confirmed + paid; price override", async () => {
  mkProducts();
  const r = await create(body({ paymentMethod: "manual", items: [{ productId: "p1", variantId: "v1", qty: 3, price: 400 }] }));
  const o = r.body.order;
  assert.deepEqual([o.subtotal, o.shipping, o.total], [1200, 0, 1200]);
  assert.deepEqual([o.payment.method, o.payment.status, o.status], ["manual", "paid", "confirmed"]);
});
test("createOrder: out of stock → 409, no order", async () => {
  mkProducts();
  const before = FakeOrder.saved.length;
  const r = await create(body({ items: [{ productId: "p1", variantId: "v1", qty: 9 }] }));
  assert.equal(r.err.statusCode, 409);
  assert.equal(FakeOrder.saved.length, before);
});
test("createOrder: if saving fails the reserved stock is given back", async () => {
  mkProducts();
  productCalls.length = 0;
  FakeOrder.failSave = true;
  const r = await create(body());
  FakeOrder.failSave = false;
  assert.match(r.err.message, /db down/);
  assert.equal(productCalls[0].$inc["variants.$.stock"], -2); // reserved…
  assert.equal(productCalls.at(-1).$inc["variants.$[v].stock"], 2); // …and restocked
});
