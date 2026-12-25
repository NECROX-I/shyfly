const slugify = require("slugify");
const Product = require("../models/Product");
const Category = require("../models/Category");
const Order = require("../models/Order");
const Coupon = require("../models/Coupon");
const User = require("../models/User");
const ContactMessage = require("../models/ContactMessage");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { escapeRegex } = require("../utils/pricing");
const cloud = require("../config/cloudinary");
const mail = require("../utils/email");
const {
  cancelAndRestock,
  reserve,
  restock,
  rzp,
  rzpEnabled,
} = require("./orderController");
const orderFlow = require("../utils/orderFlow");
const couponInput = require("../utils/couponInput");
const candy = require("../utils/candy");
const { checkPincode } = require("../utils/settings");
const CandyTransaction = require("../models/CandyTransaction");
const Review = require("../models/Review");
const Settings = require("../models/Settings");
const { getSettings, invalidate } = require("../utils/settings");

// ── Dashboard ──────────────────────────────────────────────────
exports.stats = asyncHandler(async (req, res) => {
  const since = new Date(Date.now() - 13 * 864e5);
  since.setHours(0, 0, 0, 0);
  const live = { status: { $nin: ["cancelled", "returned"] } };
  // revenue = money that really came in (paid orders still standing, minus refunds); pending = live orders not paid yet (COD / awaiting payment)
  const [totals, byStatus, series, top, low, counts, money] = await Promise.all([
    Order.aggregate([
      { $match: live },
      {
        $group: {
          _id: null,
          gross: { $sum: "$total" },
          orders: { $sum: 1 },
          collected: {
            $sum: {
              $cond: [
                { $in: ["$payment.status", ["paid", "refunded"]] },
                { $max: [0, { $subtract: ["$total", { $ifNull: ["$payment.refundedAmount", 0] }] }] },
                0,
              ],
            },
          },
          pending: { $sum: { $cond: [{ $eq: ["$payment.status", "pending"] }, "$total", 0] } },
        },
      },
    ]),
    Order.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
    Order.aggregate([
      { $match: { ...live, createdAt: { $gte: since } } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt",
              timezone: "Asia/Kolkata",
            },
          },
          orders: { $sum: 1 },
          revenue: { $sum: "$total" },
        },
      },
    ]),
    Order.aggregate([
      { $match: live },
      { $unwind: "$items" },
      {
        $group: {
          _id: "$items.product",
          name: { $first: "$items.name" },
          image: { $first: "$items.image" },
          qty: { $sum: "$items.qty" },
          revenue: { $sum: { $multiply: ["$items.price", "$items.qty"] } },
        },
      },
      { $sort: { qty: -1 } },
      { $limit: 5 },
    ]),
    Product.aggregate([
      { $addFields: { stockLeft: { $sum: "$variants.stock" } } },
      { $match: { stockLeft: { $lte: 5 }, isActive: true } },
      { $sort: { stockLeft: 1 } },
      { $limit: 8 },
      {
        $project: {
          name: 1,
          slug: 1,
          stockLeft: 1,
          images: { $slice: ["$images", 1] },
        },
      },
    ]),
    Promise.all([
      User.countDocuments({ role: "customer" }),
      Product.countDocuments(),
      ContactMessage.countDocuments({ isRead: false }),
      require("../models/ReturnRequest").countDocuments({
        status: "requested",
      }),
    ]),
    Promise.all([
      Order.aggregate([
        { $group: { _id: null, refunded: { $sum: { $ifNull: ["$payment.refundedAmount", 0] } } } },
      ]),
      User.aggregate([
        { $match: { role: "customer" } },
        { $group: { _id: null, candies: { $sum: "$candies" }, wallet: { $sum: "$wallet" } } },
      ]),
    ]),
  ]);
  const map = Object.fromEntries(series.map((s) => [s._id, s]));
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5);
    const key = new Date(d.getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
    days.push({
      date: key,
      orders: map[key]?.orders || 0,
      revenue: map[key]?.revenue || 0,
    });
  }
  res.json({
    success: true,
    totals: {
      revenue: totals[0]?.collected || 0, // collected (paid − refunded)
      pendingRevenue: totals[0]?.pending || 0, // booked but not paid yet
      grossSales: totals[0]?.gross || 0, // everything booked on live orders
      refunded: money[0][0]?.refunded || 0,
      candiesInCirculation: money[1][0]?.candies || 0,
      walletBalances: money[1][0]?.wallet || 0, // 💳 Shyfly Pay money customers are holding (owed to them as store credit)
      orders: totals[0]?.orders || 0,
      customers: counts[0],
      products: counts[1],
      unreadMessages: counts[2],
      openReturns: counts[3],
    },
    byStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
    series: days,
    topProducts: top,
    lowStock: low,
  });
});

// ── Uploads ────────────────────────────────────────────────────
exports.uploadImages = asyncHandler(async (req, res) => {
  if (!cloud.isConfigured)
    throw new ApiError(
      400,
      "Cloudinary is not configured. Paste image URLs instead, or add Cloudinary keys to .env",
    );
  if (!req.files?.length) throw new ApiError(400, "No images received");
  const images = await Promise.all(
    req.files.map((f) => cloud.uploadBuffer(f.buffer)),
  );
  res.status(201).json({ success: true, images });
});

// ── Products ───────────────────────────────────────────────────
const cleanProduct = (b) => {
  const out = { ...b };
  delete out._id;
  delete out.slug;
  delete out.soldCount;
  delete out.rating;
  if (Array.isArray(out.tags))
    out.tags = out.tags
      .map((t) => String(t).trim().toLowerCase())
      .filter(Boolean);
  if (Array.isArray(out.variants))
    out.variants = out.variants.map((v) => ({
      ...v,
      stock: Math.max(0, Number(v.stock) || 0),
    }));
  if (!out.subCategory) out.subCategory = undefined;
  return out;
};

exports.listProducts = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 20;
  const match = {};
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(req.query.q), "i");
    match.$or = [{ name: rx }, { tags: rx }];
  }
  if (req.query.category) match.category = req.query.category;
  if (req.query.status === "active") match.isActive = true;
  if (req.query.status === "hidden") match.isActive = false;
  const [products, total] = await Promise.all([
    Product.find(match)
      .populate("category", "name")
      .populate("subCategory", "name")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Product.countDocuments(match),
  ]);
  res.json({
    success: true,
    products,
    total,
    pages: Math.ceil(total / limit),
    page,
  });
});

exports.getProduct = asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id);
  if (!p) throw new ApiError(404, "Product not found");
  res.json({ success: true, product: p });
});

exports.createProduct = asyncHandler(async (req, res) => {
  const p = await Product.create(cleanProduct(req.body));
  res.status(201).json({ success: true, product: p });
});

exports.updateProduct = asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id);
  if (!p) throw new ApiError(404, "Product not found");
  const data = cleanProduct(req.body);
  if (data.images) {
    const keep = new Set(data.images.map((i) => i.publicId).filter(Boolean));
    for (const old of p.images)
      if (old.publicId && !keep.has(old.publicId)) cloud.destroy(old.publicId);
  }
  p.set(data);
  await p.save();
  res.json({ success: true, product: p });
});

exports.uploadCategoryImage = asyncHandler(async (req, res) => {
  if (!cloud.isConfigured)
    throw new ApiError(
      400,
      "Cloudinary is not configured. Add the Cloudinary keys to .env, or paste an image URL instead.",
    );
  if (!req.file) throw new ApiError(400, "No image received");
  const img = await cloud.uploadBuffer(
    req.file.buffer,
    "shyfly/categories",
    cloud.SQUARE_TX,
  );
  res.status(201).json({ success: true, image: img });
});

const cleanImage = (image, publicId) => {
  image = String(image || "").trim();
  if (image && !/^https?:\/\//i.test(image))
    throw new ApiError(400, "Image must be an http(s) link");
  return { image, imagePublicId: image ? String(publicId || "") : "" };
};

exports.deleteProduct = asyncHandler(async (req, res) => {
  const p = await Product.findByIdAndDelete(req.params.id);
  if (!p) throw new ApiError(404, "Product not found");
  p.images.forEach((i) => cloud.destroy(i.publicId));
  res.json({ success: true });
});

// ── Categories ─────────────────────────────────────────────────
exports.listCategories = asyncHandler(async (req, res) => {
  const cats = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
  const counts = await Product.aggregate([
    { $group: { _id: "$subCategory", n: { $sum: 1 } } },
  ]);
  const topCounts = await Product.aggregate([
    { $group: { _id: "$category", n: { $sum: 1 } } },
  ]);
  const c = Object.fromEntries(
    [...counts, ...topCounts]
      .filter((x) => x._id)
      .map((x) => [String(x._id), x.n]),
  );
  res.json({
    success: true,
    categories: cats.map((x) => ({
      ...x,
      productCount: c[String(x._id)] || 0,
    })),
  });
});

exports.createCategory = asyncHandler(async (req, res) => {
  const { name, parent, tagline, image, imagePublicId, sortOrder } = req.body;
  const cat = await Category.create({
    name,
    parent: parent || null,
    tagline,
    ...cleanImage(image, imagePublicId),
    sortOrder,
    slug: slugify(name, { lower: true, strict: true }),
  });
  res.status(201).json({ success: true, category: cat });
});

exports.updateCategory = asyncHandler(async (req, res) => {
  const { name, parent, tagline, image, imagePublicId, sortOrder, isActive } =
    req.body;
  const old = await Category.findById(req.params.id);
  if (!old) throw new ApiError(404, "Category not found");
  const img = cleanImage(image, imagePublicId);
  const cat = await Category.findByIdAndUpdate(
    req.params.id,
    { name, parent: parent || null, tagline, ...img, sortOrder, isActive },
    { new: true, runValidators: true },
  );
  if (old.imagePublicId && old.imagePublicId !== img.imagePublicId)
    cloud.destroy(old.imagePublicId); // replaced or removed → free the old file
  res.json({ success: true, category: cat });
});

exports.deleteCategory = asyncHandler(async (req, res) => {
  const [inUse, kids] = await Promise.all([
    Product.countDocuments({
      $or: [{ category: req.params.id }, { subCategory: req.params.id }],
    }),
    Category.countDocuments({ parent: req.params.id }),
  ]);
  if (inUse || kids)
    throw new ApiError(
      400,
      "Move or delete the products / sub-categories inside it first",
    );
  const gone = await Category.findByIdAndDelete(req.params.id);
  if (gone?.imagePublicId) cloud.destroy(gone.imagePublicId);
  res.json({ success: true });
});

// ── Orders ─────────────────────────────────────────────────────
// "2026-11-01".."2026-11-30" → whole days in India time
const dateRange = (from, to) => {
  const r = {};
  if (from) r.$gte = couponInput.toDate(String(from), false);
  if (to) r.$lte = couponInput.toDate(String(to), true);
  return Object.keys(r).length ? r : null;
};
exports.listOrders = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 20;
  const match = {};
  if (req.query.status) match.status = req.query.status;
  if (req.query.payment) match["payment.status"] = req.query.payment;
  if (req.query.method) match["payment.method"] = req.query.method;
  if (req.query.user) match.user = req.query.user;
  const range = dateRange(req.query.from, req.query.to);
  if (range) match.createdAt = range;
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(req.query.q.trim()), "i");
    match.$or = [
      { orderNumber: rx },
      { "customer.name": rx },
      { "customer.phone": rx },
      { "customer.email": rx },
      { trackingId: rx },
      { couponCode: rx },
    ];
  }
  const [orders, total] = await Promise.all([
    Order.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Order.countDocuments(match),
  ]);
  res.json({
    success: true,
    orders,
    total,
    pages: Math.ceil(total / limit),
    page,
  });
});

const PHONE_RX = /^[6-9]\d{9}$/;
const PIN_RX = /^\d{6}$/;
const clip = (v, n) => String(v ?? "").trim().slice(0, n);

exports.updateOrder = asyncHandler(async (req, res) => {
  const { status, note, courier, trackingId, adminNotes, paymentStatus, force } =
    req.body;
  const order = await Order.findById(req.params.id);
  if (!order) throw new ApiError(404, "Order not found");
  const wasStatus = order.status;

  // check the move first so nothing is half-applied
  if (status && status !== order.status) {
    if (!Order.STATUSES.includes(status))
      throw new ApiError(400, "Invalid status");
    const t = orderFlow.canTransition(order.status, status, { force: !!force });
    if (!t.ok) throw new ApiError(400, t.reason);
  }

  if (courier !== undefined) order.courier = courier;
  if (trackingId !== undefined) order.trackingId = trackingId;
  if (adminNotes !== undefined) order.adminNotes = adminNotes;

  // fix delivery details after the order is placed (wrong pincode, new phone…)
  const edited = [];
  if (req.body.customer || req.body.address) {
    if (["cancelled", "returned"].includes(order.status))
      throw new ApiError(400, "Details of a cancelled/returned order can’t be edited");
    const c = req.body.customer || {};
    if (c.name !== undefined) {
      if (!clip(c.name, 80)) throw new ApiError(400, "Enter the customer name");
      if (clip(c.name, 80) !== order.customer.name) edited.push("name");
      order.customer.name = clip(c.name, 80);
    }
    if (c.phone !== undefined) {
      const ph = String(c.phone).replace(/\D/g, "").slice(-10);
      if (!PHONE_RX.test(ph)) throw new ApiError(400, "Enter a valid 10-digit mobile number");
      if (ph !== order.customer.phone) edited.push("phone");
      order.customer.phone = ph;
    }
    if (c.email !== undefined) {
      const em = clip(c.email, 120).toLowerCase();
      if (em && !/^\S+@\S+\.\S+$/.test(em)) throw new ApiError(400, "Enter a valid email");
      if (em !== (order.customer.email || "")) edited.push("email");
      order.customer.email = em;
    }
    const a = req.body.address || {};
    for (const k of ["line1", "line2", "landmark", "city", "state"])
      if (a[k] !== undefined) {
        const v = clip(a[k], 200);
        if (["line1", "city", "state"].includes(k) && !v) throw new ApiError(400, `Address ${k} can’t be empty`);
        if (v !== (order.address[k] || "")) edited.push(k);
        order.address[k] = v;
      }
    if (a.pincode !== undefined) {
      if (!PIN_RX.test(String(a.pincode))) throw new ApiError(400, "Enter a valid 6-digit pincode");
      if (String(a.pincode) !== order.address.pincode) edited.push("pincode");
      order.address.pincode = String(a.pincode);
    }
    if (edited.length)
      order.timeline.push({
        status: order.status,
        note: `Delivery details edited by store (${[...new Set(edited)].join(", ")})`,
      });
  }

  if (
    paymentStatus &&
    ["pending", "paid", "failed", "refund_pending", "refunded"].includes(
      paymentStatus,
    )
  ) {
    order.payment.status = paymentStatus;
    if (paymentStatus === "paid" && !order.payment.paidAt)
      order.payment.paidAt = new Date();
  }
  if (status && status !== order.status) {
    const backward = orderFlow.canTransition(wasStatus, status, { force: true }).backward;
    if (status === "cancelled") {
      await cancelAndRestock(order, note || "Cancelled by store");
    } else {
      order.status = status;
      order.timeline.push({
        status,
        note: note || (backward ? "Status corrected by store" : undefined),
      });
      if (status === "delivered" && order.payment.method === "cod") {
        order.payment.status = "paid";
        order.payment.paidAt = new Date();
      }
      await order.save();
    }
    if (req.body.notify !== false) mail.sendStatusUpdate(order);
  } else await order.save();
  res.locals.audit = `${order.orderNumber}: ${wasStatus === order.status ? "details updated" : `${wasStatus} → ${order.status}`}${force ? " (forced)" : ""}`;
  res.json({ success: true, order });
});

// Order entered by the store team (phone / WhatsApp / walk-in sale). Reserves stock like a normal order.
exports.createOrder = asyncHandler(async (req, res) => {
  const b = req.body;
  const S = await getSettings();
  const c = b.customer || {};
  const a = b.address || {};
  const name = clip(c.name, 80);
  const phone = String(c.phone || "").replace(/\D/g, "").slice(-10);
  if (!name) throw new ApiError(400, "Enter the customer name");
  if (!PHONE_RX.test(phone)) throw new ApiError(400, "Enter a valid 10-digit mobile number");
  const email = clip(c.email, 120).toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "Enter a valid email");
  if (!clip(a.line1, 200) || !clip(a.city, 80) || !clip(a.state, 80))
    throw new ApiError(400, "Address line, city and state are required");
  if (!PIN_RX.test(String(a.pincode || ""))) throw new ApiError(400, "Enter a valid 6-digit pincode");
  if (!Array.isArray(b.items) || !b.items.length) throw new ApiError(400, "Add at least one item");
  const method = ["cod", "manual"].includes(b.paymentMethod) ? b.paymentMethod : "cod";

  let userId;
  if (b.userId) {
    const u = await User.findOne({ _id: b.userId, role: "customer" }).select("_id");
    if (!u) throw new ApiError(404, "Customer account not found");
    userId = u._id;
  }

  // merge duplicate lines, load products
  const merged = new Map();
  for (const it of b.items) {
    const key = `${it.productId}:${it.variantId || ""}`;
    const prev = merged.get(key);
    const qty = Math.max(1, Math.min(50, Math.floor(Number(it.qty) || 1)));
    merged.set(key, { ...it, qty: Math.min(50, (prev ? prev.qty : 0) + qty) });
  }
  const products = await Product.find({ _id: { $in: [...merged.values()].map((i) => i.productId) } });
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const lines = [];
  for (const it of merged.values()) {
    const p = byId.get(String(it.productId));
    if (!p) throw new ApiError(400, "A selected product no longer exists");
    const v = it.variantId ? p.variants.id(it.variantId) : p.variants.length === 1 ? p.variants[0] : null;
    if (!v) throw new ApiError(400, `Choose a size/colour for "${p.name}"`);
    if (v.stock < it.qty)
      throw new ApiError(409, v.stock ? `Only ${v.stock} left of "${p.name}"` : `"${p.name}" is out of stock`);
    const price = it.price !== undefined && it.price !== "" ? Math.round(Number(it.price)) : p.price;
    if (!Number.isFinite(price) || price < 0) throw new ApiError(400, `Invalid price for "${p.name}"`);
    lines.push({
      product: p._id,
      variantId: v._id,
      name: p.name,
      slug: p.slug,
      image: p.images?.[0]?.url || "",
      size: v.size,
      color: v.color,
      price,
      qty: it.qty,
    });
  }
  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const discount = Math.min(subtotal, Math.max(0, Math.round(Number(b.discount) || 0)));
  const after = subtotal - discount;
  const shipping =
    b.shipping !== undefined && b.shipping !== ""
      ? Math.max(0, Math.round(Number(b.shipping) || 0))
      : after >= S.freeShippingMin ? 0 : S.shippingFee;
  const total = after + shipping;
  const paid = method === "manual" ? b.paid !== false : !!b.paid;
  const pin = checkPincode(S, String(a.pincode));

  await reserve(lines);
  try {
    const order = new Order({
      user: userId,
      createdBy: req.user._id,
      customer: { name, phone, email },
      address: {
        line1: clip(a.line1, 200),
        line2: clip(a.line2, 200),
        landmark: clip(a.landmark, 200),
        city: clip(a.city, 80),
        state: clip(a.state, 80),
        pincode: String(a.pincode),
      },
      items: lines,
      subtotal,
      discount,
      shipping,
      codFee: 0,
      total,
      notes: clip(b.notes, 500),
      adminNotes: clip(b.adminNotes, 500),
      eta: pin.serviceable ? { from: pin.from, to: pin.to } : undefined,
      payment: { method, status: paid ? "paid" : "pending", paidAt: paid ? new Date() : undefined },
      status: paid ? "confirmed" : "placed",
      timeline: [
        {
          status: paid ? "confirmed" : "placed",
          note: `Order entered by ${req.user.name || "store"}${paid ? " — paid" : method === "cod" ? " (Cash on Delivery)" : ""}`,
        },
      ],
    });
    await order.save();
    if (b.notify !== false) require("../utils/notify").orderPlaced(order, req);
    res.locals.audit = `${order.orderNumber}: manual order ₹${total} for ${name}`;
    res.status(201).json({ success: true, order });
  } catch (e) {
    await restock(lines);
    throw e;
  }
});

// ── Coupons ────────────────────────────────────────────────────
exports.listCoupons = asyncHandler(async (req, res) =>
  res.json({
    success: true,
    coupons: await Coupon.find().sort({ createdAt: -1 }),
  }),
);
exports.createCoupon = asyncHandler(async (req, res) => {
  const coupon = await Coupon.create(couponInput.clean(req.body));
  res.locals.audit = `Coupon ${coupon.code} created`;
  res.status(201).json({ success: true, coupon });
});
exports.updateCoupon = asyncHandler(async (req, res) => {
  const c = await Coupon.findById(req.params.id);
  if (!c) throw new ApiError(404, "Coupon not found");
  const set = couponInput.clean(req.body, { partial: true });
  Object.assign(c, set);
  if (c.type === "percent" && c.value > 100)
    throw new ApiError(400, "Percent can’t be more than 100");
  await c.save();
  res.locals.audit = `Coupon ${c.code}: ${Object.keys(set).join(", ")}`;
  res.json({ success: true, coupon: c });
});
exports.deleteCoupon = asyncHandler(async (req, res) => {
  const c = await Coupon.findByIdAndDelete(req.params.id);
  if (c) res.locals.audit = `Coupon ${c.code} deleted`;
  res.json({ success: true });
});

// ── Messages & newsletter ──────────────────────────────────────
exports.messages = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 50;
  const match = {};
  if (["contact", "newsletter"].includes(req.query.type)) match.type = req.query.type;
  if (req.query.unread === "true") match.isRead = false;
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
    match.$or = [{ name: rx }, { email: rx }, { phone: rx }, { message: rx }];
  }
  const [messages, total, unread] = await Promise.all([
    ContactMessage.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    ContactMessage.countDocuments(match),
    ContactMessage.countDocuments({ isRead: false }),
  ]);
  res.json({ success: true, messages, total, unread, pages: Math.ceil(total / limit), page });
});
exports.markMessage = asyncHandler(async (req, res) => {
  await ContactMessage.findByIdAndUpdate(req.params.id, {
    isRead: req.path.endsWith("/unread") ? false : true,
  });
  res.json({ success: true });
});
exports.readAllMessages = asyncHandler(async (req, res) => {
  const r = await ContactMessage.updateMany({ isRead: false }, { isRead: true });
  res.locals.audit = `${r.modifiedCount} messages marked read`;
  res.json({ success: true, count: r.modifiedCount });
});
exports.deleteMessage = asyncHandler(async (req, res) => {
  const m = await ContactMessage.findByIdAndDelete(req.params.id);
  if (!m) throw new ApiError(404, "Message not found");
  res.locals.audit = `Deleted ${m.type} from ${m.email || m.name || m.phone || "unknown"}`;
  res.json({ success: true });
});
// CSV — newsletter sign-ups by default (?type=contact for enquiries, ?type=all for everything)
exports.messagesCsv = asyncHandler(async (req, res) => {
  const match = req.query.type === "all" ? {} : { type: req.query.type === "contact" ? "contact" : "newsletter" };
  const rows = await ContactMessage.find(match).sort({ createdAt: -1 }).limit(50000).lean();
  const esc = (v) => {
    v = v === undefined || v === null ? "" : String(v);
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="shyfly-${req.query.type || "newsletter"}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(
    "\ufeff" +
      ["Type,Date,Name,Email,Phone,Message", ...rows.map((m) => [m.type, new Date(m.createdAt).toISOString().slice(0, 10), m.name, m.email, m.phone, m.message].map(esc).join(","))].join("\n"),
  );
});

// ── Store settings (owner-editable, no server access needed) ───
exports.getSettings = asyncHandler(async (req, res) => {
  invalidate();
  res.json({
    success: true,
    settings: await getSettings(),
    razorpayKeys: rzpEnabled(),
  });
});

exports.updateSettings = asyncHandler(async (req, res) => {
  const b = req.body;
  const set = {};
  for (const k of [
    "freeShippingMin",
    "shippingFee",
    "codFee",
    "codMax",
    "returnWindowDays",
    "processingDays",
    "deliveryMinDays",
    "deliveryMaxDays",
  ])
    if (b[k] !== undefined && b[k] !== "") {
      const n = Number(b[k]);
      if (!Number.isFinite(n) || n < 0) throw new ApiError(400, `Invalid ${k}`);
      set[k] = n;
    }
  if (
    set.deliveryMinDays !== undefined &&
    set.deliveryMaxDays !== undefined &&
    set.deliveryMinDays > set.deliveryMaxDays
  )
    throw new ApiError(400, "Minimum delivery days cannot exceed maximum");
  for (const k of ["codEnabled", "onlineEnabled"])
    if (typeof b[k] === "boolean") set[k] = b[k];
  // 🍬 candy rules
  for (const k of ["candySignupBonus", "candyReferralBonus", "candyMaxRedeemPercent"])
    if (b[k] !== undefined && b[k] !== "") {
      const n = Math.floor(Number(b[k]));
      if (!Number.isFinite(n) || n < 0 || n > 100000) throw new ApiError(400, `Invalid ${k}`);
      if (k === "candyMaxRedeemPercent" && n > 90)
        throw new ApiError(400, "Candies can pay at most 90% of an order");
      set[k] = n;
    }
  // 💳 Shyfly Pay
  if (typeof b.walletTopupEnabled === "boolean") set.walletTopupEnabled = b.walletTopupEnabled;
  for (const k of ["walletMinTopup", "walletMaxBalance"])
    if (b[k] !== undefined && b[k] !== "") {
      const n = Math.floor(Number(b[k]));
      if (!Number.isFinite(n) || n < (k === "walletMinTopup" ? 1 : 0) || n > 1000000) throw new ApiError(400, `Invalid ${k === "walletMinTopup" ? "minimum top-up" : "maximum wallet balance"}`);
      set[k] = n;
    }
  if (set.walletMinTopup !== undefined && set.walletMaxBalance !== undefined && set.walletMinTopup > set.walletMaxBalance)
    throw new ApiError(400, "Minimum top-up cannot be more than the maximum wallet balance");
  if (typeof b.notifyEmail === "string") {
    const em = b.notifyEmail.trim().toLowerCase();
    if (em && !/^\S+@\S+\.\S+$/.test(em)) throw new ApiError(400, "Enter a valid alert email");
    set.notifyEmail = em;
  }
  for (const k of [
    "storeName",
    "businessName",
    "address",
    "gstin",
    "supportPhone",
    "supportEmail",
    "whatsapp",
  ])
    if (typeof b[k] === "string") set[k] = b[k].trim().slice(0, 300);
  if (Array.isArray(b.announcements))
    set.announcements = b.announcements
      .map((x) => String(x).trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 8);
  if (Array.isArray(b.blockedPincodes))
    set.blockedPincodes = b.blockedPincodes
      .map((x) => String(x).replace(/\D/g, ""))
      .filter(Boolean)
      .slice(0, 500);
  if (Array.isArray(b.fastZones))
    set.fastZones = b.fastZones
      .map((z) => ({
        label: String(z.label || "").slice(0, 40),
        prefix: String(z.prefix || "")
          .replace(/\D/g, "")
          .slice(0, 6),
        minDays: Number(z.minDays) || 0,
        maxDays: Number(z.maxDays) || 0,
      }))
      .filter((z) => z.prefix && z.maxDays >= z.minDays)
      .slice(0, 50);
  // website content
  const KINDS = [
    "ornaments",
    "clothing",
    "footwear",
    "handbags",
    "eyewear",
    "accessories",
  ];
  const str = (v, n) =>
    String(v ?? "")
      .trim()
      .slice(0, n);
  const link = (v) => {
    const x = str(v, 200);
    return x.startsWith("/") || /^https?:\/\//.test(x)
      ? x
      : x
        ? `/${x}`
        : "/shop";
  };
  // photos on the home page: an https link (pasted or uploaded to Cloudinary) or a site path like /banner.jpg.
  // The Cloudinary id is kept only while the photo is the uploaded one, so replaced/removed uploads can be freed after the save.
  const photo = (x, publicId, where) => {
    const image = str(x, 500);
    if (image && !/^(https?:\/\/|\/)/i.test(image))
      throw new ApiError(400, `${where}: the photo must be a link starting with https://`);
    return { image, imagePublicId: image ? str(publicId, 200) : "" };
  };
  if (Array.isArray(b.heroSlides))
    set.heroSlides = b.heroSlides
      .slice(0, 6)
      .map((h, i) => {
        const p = photo(h.image, h.imagePublicId, `Banner slide ${i + 1}`);
        return {
          eyebrow: str(h.eyebrow, 40),
          title1: str(h.title1, 40),
          title2: str(h.title2, 40),
          sub: str(h.sub, 220),
          cta: str(h.cta, 30) || "Shop now",
          to: link(h.to),
          kind: KINDS.includes(h.kind) ? h.kind : "ornaments",
          ...p,
          layout: h.layout === "full" && p.image ? "full" : "circle",
        };
      })
      // a slide needs words — or, for a full-photo poster, just the photo
      .filter((h) => h.title1 || h.title2 || (h.layout === "full" && h.image));
  if (Array.isArray(b.promoTiles))
    set.promoTiles = b.promoTiles
      .slice(0, 6)
      .map((t, i) => ({
        tag: str(t.tag, 16),
        label: str(t.label, 60),
        sub: str(t.sub, 30),
        to: link(t.to),
        kind: KINDS.includes(t.kind) ? t.kind : "ornaments",
        ...photo(t.image, t.imagePublicId, `Promo tile ${i + 1}`),
      }))
      .filter((t) => t.label);
  if (b.specialTiles && typeof b.specialTiles === "object") {
    const prev =
      (await Settings.findOne({ key: "main" }).lean())?.specialTiles || {};
    const tile = (t = {}, def, old = {}) => {
      const image = str(t.image, 500);
      if (image && !/^https?:\/\//i.test(image))
        throw new ApiError(400, "Image must be an http(s) link");
      const imagePublicId = image ? str(t.imagePublicId, 200) : "";
      if (old.imagePublicId && old.imagePublicId !== imagePublicId)
        cloud.destroy(old.imagePublicId); // replaced/removed → free old file
      return { label: str(t.label, 24) || def, image, imagePublicId };
    };
    set.specialTiles = {
      newIn: tile(b.specialTiles.newIn, "New In", prev.newIn),
      sale: tile(b.specialTiles.sale, "Sale", prev.sale),
    };
  }
  if (b.social && typeof b.social === "object")
    set.social = {
      instagram: str(b.social.instagram, 300),
      facebook: str(b.social.facebook, 300),
      youtube: str(b.social.youtube, 300),
    };
  if (b.about && typeof b.about === "object")
    set.about = {
      heading: str(b.about.heading, 150),
      intro: str(b.about.intro, 400),
      story: str(b.about.story, 3000),
    };
  if (b.policies && typeof b.policies === "object")
    set.policies = Object.fromEntries(
      ["shipping", "returns", "privacy", "terms"].map((k) => [
        k,
        str(b.policies[k], 6000),
      ]),
    );
  if (typeof b.footerTagline === "string")
    set.footerTagline = str(b.footerTagline, 250);
  const before = await Settings.findOneAndUpdate(
    { key: "main" },
    { $set: set },
    { upsert: true, setDefaultsOnInsert: true },
  ); // returns the document as it was before this save
  invalidate();
  // free the Cloudinary files of home-page photos that were replaced or removed (only after the save went through)
  if (set.heroSlides || set.promoTiles) {
    const photos = (d) => [...(d.heroSlides || []), ...(d.promoTiles || [])];
    const now = photos({
      heroSlides: set.heroSlides ?? before?.heroSlides,
      promoTiles: set.promoTiles ?? before?.promoTiles,
    });
    const used = new Set(now.map((x) => x.imagePublicId).filter(Boolean));
    for (const old of photos(before || {}))
      if (old.imagePublicId && !used.has(old.imagePublicId))
        cloud.destroy(old.imagePublicId);
  }
  res.locals.audit = `Settings: ${Object.keys(set).join(", ")}`;
  res.json({ success: true, settings: await getSettings() });
});

// ── Refund a paid online order through Razorpay ────────────────
exports.refundOrder = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) throw new ApiError(404, "Order not found");
  if (order.payment.method !== "razorpay" || !order.payment.razorpayPaymentId)
    throw new ApiError(
      400,
      "Only paid online orders can be refunded here. For COD, refund manually and mark payment as refunded.",
    );
  if (!["paid", "refund_pending"].includes(order.payment.status))
    throw new ApiError(400, "This order has no refundable payment");
  if (!rzpEnabled())
    throw new ApiError(400, "Razorpay keys are not configured");
  // 💳 the part paid with Shyfly Pay is refunded to the wallet (automatically on cancel); this button handles the online part
  const online = Math.max(0, order.total - (order.walletUsed || 0));
  if (online === 0) throw new ApiError(400, "This order was paid entirely with Shyfly Pay — nothing to refund online.");
  const amount = Math.min(Number(req.body.amount) || online, online);
  try {
    const r = await rzp().payments.refund(order.payment.razorpayPaymentId, {
      amount: Math.round(amount * 100),
      notes: {
        order: order.orderNumber,
        reason: String(req.body.reason || "Store refund").slice(0, 100),
      },
    });
    order.payment.status = "refunded";
    order.payment.refundId = r.id;
    order.payment.refundedAt = new Date();
    order.payment.refundedAmount = (order.walletRefunded || 0) + amount;
    order.timeline.push({
      status: order.status,
      note: `Refund of ₹${amount} initiated (${r.id})`,
    });
    await order.save();
    res.json({ success: true, order });
  } catch (e) {
    throw new ApiError(
      400,
      e?.error?.description || e.message || "Razorpay refund failed",
    );
  }
});

// ── Team & security ────────────────────────────────────────────
const crypto = require("crypto");
const { EJSON } = require("mongoose").mongo.BSON;

exports.listAdmins = asyncHandler(async (req, res) => {
  const admins = await User.find({ role: "admin" })
    .sort({ createdAt: 1 })
    .select("name email isActive createdAt");
  res.json({ success: true, admins });
});

exports.createAdmin = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!email || !/^\S+@\S+\.\S+$/.test(email))
    throw new ApiError(400, "Enter a valid email");
  const existing = await User.findOne({ email: String(email).toLowerCase() });
  if (existing) {
    existing.role = "admin";
    existing.isActive = true;
    await existing.save();
    return res
      .status(201)
      .json({
        success: true,
        admin: {
          _id: existing._id,
          name: existing.name,
          email: existing.email,
          isActive: true,
        },
        promoted: true,
      });
  }
  if (!name || !password || String(password).length < 8)
    throw new ApiError(
      400,
      "Name and a password of at least 8 characters are required",
    );
  const u = await User.create({ name, email, password, role: "admin" });
  res
    .status(201)
    .json({
      success: true,
      admin: { _id: u._id, name: u.name, email: u.email, isActive: true },
    });
});

exports.updateAdmin = asyncHandler(async (req, res) => {
  const u = await User.findOne({ _id: req.params.id, role: "admin" }).select(
    "+password",
  );
  if (!u) throw new ApiError(404, "Admin not found");
  const { isActive, password, remove } = req.body;
  const isSelf = String(u._id) === String(req.user._id);
  if ((isActive === false || remove) && isSelf)
    throw new ApiError(400, "You cannot deactivate or remove your own account");
  if (isActive === false || remove) {
    const others = await User.countDocuments({
      role: "admin",
      isActive: true,
      _id: { $ne: u._id },
    });
    if (!others)
      throw new ApiError(400, "At least one active admin must remain");
  }
  if (remove) u.role = "customer";
  if (typeof isActive === "boolean") u.isActive = isActive;
  if (password) {
    if (String(password).length < 8)
      throw new ApiError(400, "Password must be at least 8 characters");
    u.password = password;
  }
  // new password / deactivated / removed → every device that is still logged in is signed out
  if (password || isActive === false || remove) u.tokenVersion = (u.tokenVersion || 0) + 1;
  await u.save();
  res.locals.audit = `${u.email}: ${[remove && "removed from team", isActive === false && "deactivated", isActive === true && "activated", password && "password reset"].filter(Boolean).join(", ") || "updated"}`;
  res.json({ success: true });
});

// ── Setup status (what is configured on the server) ────────────
exports.setupStatus = asyncHandler(async (req, res) => {
  const S = await getSettings();
  res.json({
    success: true,
    checks: [
      {
        key: "razorpay",
        label: "Online payments (Razorpay keys)",
        ok: rzpEnabled(),
        help: "Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.",
      },
      {
        key: "webhook",
        label: "Payment webhook secret",
        ok: !!process.env.RAZORPAY_WEBHOOK_SECRET,
        help: "Add RAZORPAY_WEBHOOK_SECRET and the webhook URL in the Razorpay dashboard.",
      },
      {
        key: "cloudinary",
        label: "Photo uploads (Cloudinary)",
        ok: cloud.isConfigured,
        help: "Add the three CLOUDINARY_* keys. Until then, paste image URLs.",
      },
      {
        key: "email",
        label: `Invoice & order emails (${mailer.emailProvider() || "not set"})`,
        ok: mailer.emailEnabled(),
        help: "Add BREVO_API_KEY (no domain needed) or RESEND_API_KEY (needs a verified domain), plus EMAIL_FROM. Set the alert address in Admin → Settings. Until then use the WhatsApp button on each order.",
      },
      {
        key: "wa",
        label: "Automatic WhatsApp invoice (optional)",
        ok: require("../utils/whatsapp").waEnabled(),
        help: "Optional: needs Meta WhatsApp Cloud API. Without it, use the one-click WhatsApp button in Admin → Orders.",
      },
      {
        key: "business",
        label: "Business name & address filled in",
        ok: !!(S.businessName && S.address),
        help: "Fill Admin → Store settings → Business details (needed for invoices).",
      },
      {
        key: "whatsapp",
        label: "WhatsApp number set",
        ok: !!S.whatsapp,
        help: "Add it in Store settings → Business details.",
      },
      {
        key: "secret",
        label: "Strong login secret",
        ok: (process.env.JWT_SECRET || "").length >= 32,
        help: "Set JWT_SECRET to a random 32+ character value.",
      },
      {
        key: "prod",
        label: "Running in production mode",
        ok: process.env.NODE_ENV === "production",
        help: "Set NODE_ENV=production on the host.",
      },
    ],
  });
});

// ── Backups & exports ──────────────────────────────────────────
exports.backup = asyncHandler(async (req, res) => {
  // keys are the MongoDB collection names, so `npm run restore -- <file>` can put each one back
  const data = {
    meta: {
      app: "shyfly",
      exportedAt: new Date().toISOString(),
      note: 'Customer passwords are NOT included. Customers can use "Forgot password" after a restore.',
    },
    settings: await Settings.find().lean(),
    categories: await Category.find().lean(),
    products: await Product.find().lean(),
    orders: await Order.find().lean(),
    returnrequests: await require("../models/ReturnRequest").find().lean(),
    coupons: await Coupon.find().lean(),
    reviews: await Review.find().lean(),
    candytransactions: await CandyTransaction.find().lean(),
    wallettransactions: await require("../models/WalletTransaction").find().lean(),
    wallettopups: await require("../models/WalletTopup").find().lean(),
    contactmessages: await ContactMessage.find().lean(),
    users: await User.find()
      .select("-password -resetTokenHash -resetExpires")
      .lean(),
  };
  res.setHeader("Content-Type", "application/json");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="shyfly-backup-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  res.send(EJSON.stringify(data, { relaxed: true }));
});

exports.ordersCsv = asyncHandler(async (req, res) => {
  const match = {};
  const range = dateRange(req.query.from, req.query.to);
  if (range) match.createdAt = range;
  if (req.query.status) match.status = req.query.status;
  const orders = await Order.find(match).sort({ createdAt: -1 }).limit(20000);
  const esc = (v) => {
    v = v === undefined || v === null ? "" : String(v);
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const head = [
    "Order",
    "Date",
    "Customer",
    "Phone",
    "Email",
    "City",
    "State",
    "Pincode",
    "Items",
    "Subtotal",
    "Discount",
    "Coupon",
    "Shipping",
    "COD fee",
    "Total",
    "Payment",
    "Payment status",
    "Status",
    "Courier",
    "Tracking",
  ];
  const rows = orders.map((o) =>
    [
      o.orderNumber,
      o.createdAt.toISOString().slice(0, 10),
      o.customer.name,
      o.customer.phone,
      o.customer.email,
      o.address.city,
      o.address.state,
      o.address.pincode,
      o.items
        .map(
          (i) =>
            `${i.name}${i.size ? " " + i.size : ""}${i.color ? " " + i.color : ""} x${i.qty}`,
        )
        .join(" | "),
      o.subtotal,
      o.discount,
      o.couponCode,
      o.shipping,
      o.codFee,
      o.total,
      o.payment.method,
      o.payment.status,
      o.status,
      o.courier,
      o.trackingId,
    ]
      .map(esc)
      .join(","),
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="shyfly-orders-${new Date().toISOString().slice(0, 10)}.csv"`,
  );
  res.send("\ufeff" + [head.join(","), ...rows].join("\n"));
});

// ── Invoice delivery helpers ───────────────────────────────────
const notify = require("../utils/notify");
const mailer = require("../utils/email");

exports.invoiceLink = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) throw new ApiError(404, "Order not found");
  if (!order.invoiceToken) {
    order.invoiceToken = crypto.randomBytes(12).toString("hex");
    await order.save();
  }
  const l = notify.links(order, req);
  res.json({
    success: true,
    ...l,
    phone: `91${order.customer.phone}`,
    emailReady: mailer.emailEnabled() && !!order.customer.email,
  });
});

exports.sendInvoiceEmail = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) throw new ApiError(404, "Order not found");
  if (!order.customer.email)
    throw new ApiError(400, "This customer did not give an email address");
  if (!mailer.emailEnabled())
    throw new ApiError(
      400,
      "Email is not set up yet (see Setup checklist). Use WhatsApp instead.",
    );
  if (!order.invoiceToken) {
    order.invoiceToken = crypto.randomBytes(12).toString("hex");
    await order.save();
  }
  const ok = await mailer.sendInvoice(order, {
    pdf: await notify.pdfFor(order),
    link: notify.links(order, req).pdf,
  });
  if (!ok)
    throw new ApiError(
      400,
      "The email service rejected the message. Check the Setup checklist and server logs.",
    );
  res.json({ success: true });
});

// ── Bulk product actions: delete / hide / show — selected ids, or everything matching the current filters ──
exports.bulkProducts = asyncHandler(async (req, res) => {
  const { action, ids, all, filter = {} } = req.body;
  if (!["delete", "hide", "show"].includes(action))
    throw new ApiError(400, "Invalid action");
  let match;
  if (all) {
    match = {};
    if (filter.q) {
      const rx = new RegExp(escapeRegex(filter.q), "i");
      match.$or = [{ name: rx }, { tags: rx }];
    }
    if (filter.category) match.category = filter.category;
    if (filter.status === "active") match.isActive = true;
    if (filter.status === "hidden") match.isActive = false;
  } else {
    if (!Array.isArray(ids) || !ids.length)
      throw new ApiError(400, "Select at least one product");
    match = { _id: { $in: ids.slice(0, 2000) } };
  }
  if (action === "delete") {
    const prods = await Product.find(match).select("images");
    prods.forEach((p) => p.images.forEach((i) => cloud.destroy(i.publicId)));
    const r = await Product.deleteMany({
      _id: { $in: prods.map((p) => p._id) },
    });
    return res.json({ success: true, affected: r.deletedCount });
  }
  const r = await Product.updateMany(match, {
    $set: { isActive: action === "show" },
  });
  res.json({ success: true, affected: r.modifiedCount });
});
