const crypto = require("crypto");
const Razorpay = require("razorpay");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Coupon = require("../models/Coupon");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { getSettings, checkPincode } = require("../utils/settings");
const mail = require("../utils/email");
const candy = require("../utils/candy");
const wallet = require("../utils/wallet");
const couponContext = require("../utils/couponContext");
const notify = require("../utils/notify");
const crypto2 = require("crypto");
const ReturnRequest = require("../models/ReturnRequest");

const rzpEnabled = () =>
  !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const rzp = () =>
  new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ── stock helpers ──────────────────────────────────────────────
const reserve = async (lines) => {
  const done = [];
  try {
    for (const l of lines) {
      const r = await Product.updateOne(
        {
          _id: l.product,
          isActive: true,
          variants: {
            $elemMatch: { _id: l.variantId, stock: { $gte: l.qty } },
          },
        },
        { $inc: { "variants.$.stock": -l.qty, soldCount: l.qty } },
      );
      if (!r.modifiedCount)
        throw new ApiError(409, `Sorry, "${l.name}" just went out of stock`);
      done.push(l);
    }
  } catch (e) {
    await restock(done);
    throw e;
  }
};

const restock = async (lines) => {
  for (const l of lines)
    await Product.updateOne(
      { _id: l.product },
      { $inc: { "variants.$[v].stock": l.qty, soldCount: -l.qty } },
      { arrayFilters: [{ "v._id": l.variantId }] },
    );
};

// 💳 give the wallet-paid part of an order back to the wallet (once — safe to call again). Returns the ₹ credited.
const refundWalletPart = async (order, why) => {
  const left = Math.max(0, (order.walletUsed || 0) - (order.walletRefunded || 0));
  if (!left || !order.user) return 0;
  try {
    const bal = await wallet.credit(order.user, left, "refund", why, order);
    if (bal === null) return 0;
    order.walletRefunded = (order.walletRefunded || 0) + left;
    order.payment.refundedAmount = (order.payment.refundedAmount || 0) + left;
    order.payment.refundedAt = new Date();
    order.timeline.push({ status: order.status, note: `₹${left} returned to Shyfly Pay` });
    return left;
  } catch (e) {
    console.error("wallet refund failed:", order.orderNumber, e.message);
    return 0;
  }
};
exports.refundWalletPart = refundWalletPart;

// Paid order cancelled → send the money back straight away. The wallet part was already credited back to Shyfly Pay;
// the online (Razorpay) part goes to the original payment method. If Razorpay refuses, it stays 'refund_pending'
// and the admin can retry from Orders → Refund.
const autoRefund = async (order) => {
  const online = Math.max(0, (order.total || 0) - (order.walletUsed || 0));
  if (online === 0) {
    // paid entirely with Shyfly Pay — the wallet credit was the whole refund
    if ((order.walletRefunded || 0) >= (order.walletUsed || 0)) order.payment.status = "refunded";
    return;
  }
  if (
    order.payment.method !== "razorpay" ||
    !order.payment.razorpayPaymentId ||
    !rzpEnabled()
  )
    return;
  try {
    const r = await rzp().payments.refund(order.payment.razorpayPaymentId, {
      amount: Math.round(online * 100),
      notes: { order: order.orderNumber, reason: "Order cancelled" },
    });
    order.payment.status = "refunded";
    order.payment.refundId = r.id;
    order.payment.refundedAt = new Date();
    order.payment.refundedAmount = (order.walletRefunded || 0) + online;
    order.timeline.push({
      status: "cancelled",
      note: `Refund of ₹${online} initiated`,
    });
  } catch (e) {
    console.error(
      "Auto-refund failed for",
      order.orderNumber,
      e?.error?.description || e.message,
    );
  }
};

const cancelAndRestock = async (order, note) => {
  if (!order.stockRestored) {
    await restock(order.items);
    order.stockRestored = true;
  }
  order.status = "cancelled";
  if (order.payment.status === "paid") order.payment.status = "refund_pending";
  else if (order.payment.status === "pending") order.payment.status = "failed";
  order.timeline.push({ status: "cancelled", note });
  // 🍬 give back candies that were used on this order (once)
  if (order.candyUsed > 0 && !order.candyRefunded && order.user) {
    try {
      await candy.credit(
        order.user,
        order.candyUsed,
        "refund",
        `Order ${order.orderNumber} cancelled`,
        order,
      );
      order.candyRefunded = true;
    } catch (e) {
      console.error("candy refund failed:", order.orderNumber, e.message);
    }
  }
  // 💳 …and the part paid with Shyfly Pay
  const walletBack = await refundWalletPart(order, `Order ${order.orderNumber} cancelled`);
  if (order.payment.status === "failed" && walletBack) order.payment.status = "refunded"; // nothing else was ever collected
  if (order.payment.status === "refund_pending") await autoRefund(order);
  await order.save();
};
exports.cancelAndRestock = cancelAndRestock;
exports.reserve = reserve;
exports.rzp = rzp;
exports.restock = restock;
exports.rzpEnabled = rzpEnabled;

const markPaid = async (order, paymentId, req) => {
  if (
    order.payment.status === "paid" ||
    order.payment.status === "refund_pending"
  )
    return order;
  if (order.status === "cancelled") {
    // paid after we released the stock
    order.payment.status = "refund_pending";
    order.payment.razorpayPaymentId = paymentId;
    order.timeline.push({
      status: "cancelled",
      note: "Payment received after expiry — refund to be issued",
    });
    return order.save();
  }
  order.payment.status = "paid";
  order.payment.razorpayPaymentId = paymentId;
  order.payment.paidAt = new Date();
  order.status = "confirmed";
  order.timeline.push({ status: "confirmed", note: "Payment received" });
  await order.save();
  notify.orderPlaced(order, req);
  return order;
};

const publicOrder = (o) => ({
  _id: o._id,
  orderNumber: o.orderNumber,
  status: o.status,
  timeline: o.timeline,
  items: o.items,
  subtotal: o.subtotal,
  discount: o.discount,
  shipping: o.shipping,
  codFee: o.codFee,
  candyUsed: o.candyUsed || 0,
  walletUsed: o.walletUsed || 0,
  total: o.total,
  couponCode: o.couponCode,
  courier: o.courier,
  trackingId: o.trackingId,
  createdAt: o.createdAt,
  invoiceToken: o.invoiceToken,
  eta: o.eta,
  customer: {
    name: o.customer.name,
    phone: o.customer.phone,
    email: o.customer.email,
  },
  address: {
    line1: o.address.line1,
    line2: o.address.line2,
    landmark: o.address.landmark,
    city: o.address.city,
    state: o.address.state,
    pincode: o.address.pincode,
  },
  payment: {
    method: o.payment.method,
    status: o.payment.status,
    refundedAmount: o.payment.refundedAmount || 0,
  },
});

// ── Place order ────────────────────────────────────────────────
// Remember the delivery address on the account (first one becomes the default) so the next checkout is pre-filled.
const saveAddress = async (user, a, c) => {
  if (!user) return;
  try {
    const norm = (x) =>
      String(x || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
    if (
      !user.addresses.some(
        (x) => x.pincode === a.pincode && norm(x.line1) === norm(a.line1),
      )
    ) {
      if (user.addresses.length >= 5) {
        const i = user.addresses.findIndex((x) => !x.isDefault);
        user.addresses.splice(i < 0 ? 0 : i, 1);
      }
      user.addresses.push({
        label: "Home",
        name: c.name,
        phone: c.phone,
        line1: a.line1,
        line2: a.line2,
        landmark: a.landmark,
        city: a.city,
        state: a.state,
        pincode: a.pincode,
        isDefault: user.addresses.length === 0,
      });
    }
    if (
      !user.phone &&
      c.phone &&
      !(await user.constructor.exists({ phone: c.phone }))
    )
      user.phone = c.phone;
    await user.save();
  } catch (e) {
    console.error("saveAddress failed:", e.message);
  }
};

exports.placeOrder = asyncHandler(async (req, res) => {
  const { items, customer, address, paymentMethod, couponCode, notes } =
    req.body;
  const S = await getSettings();
  const R = {
    freeShippingMin: S.freeShippingMin,
    shippingFee: S.shippingFee,
    codFee: S.codFee,
    codMax: S.codMax,
  };

  if (paymentMethod === "razorpay" && (!rzpEnabled() || !S.onlineEnabled))
    throw new ApiError(
      400,
      "Online payment is not available right now. Please choose Cash on Delivery.",
    );

  // merge duplicate lines
  const merged = new Map();
  for (const it of items) {
    const key = `${it.productId}:${it.variantId || ""}`;
    const prev = merged.get(key);
    merged.set(key, {
      ...it,
      qty: Math.min(10, (prev ? prev.qty : 0) + Number(it.qty)),
    });
  }
  const products = await Product.find({
    _id: { $in: [...merged.values()].map((i) => i.productId) },
    isActive: true,
  });
  const byId = new Map(products.map((p) => [String(p._id), p]));

  const lines = [];
  for (const it of merged.values()) {
    const p = byId.get(String(it.productId));
    if (!p)
      throw new ApiError(400, "An item in your bag is no longer available");
    const v = it.variantId
      ? p.variants.id(it.variantId)
      : p.variants.length === 1
        ? p.variants[0]
        : null;
    if (!v)
      throw new ApiError(400, `Please choose a size/colour for "${p.name}"`);
    if (v.stock < it.qty)
      throw new ApiError(
        409,
        v.stock
          ? `Only ${v.stock} left of "${p.name}"`
          : `"${p.name}" is out of stock`,
      );
    lines.push({
      product: p._id,
      variantId: v._id,
      name: p.name,
      slug: p.slug,
      image: p.images?.[0]?.url || "",
      size: v.size,
      color: v.color,
      price: p.price,
      qty: it.qty,
    });
  }

  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  let discount = 0;
  let coupon = null;
  if (couponCode) {
    coupon = await Coupon.findOne({
      code: String(couponCode).toUpperCase().trim(),
    });
    if (!coupon) throw new ApiError(400, "Invalid coupon code");
    const ctx = await couponContext.build(coupon, { userId: req.user?._id, phone: customer?.phone });
    const c = coupon.compute(subtotal, ctx);
    if (c.error) throw new ApiError(400, c.error);
    discount = c.amount;
  }
  const afterDiscount = subtotal - discount;
  const shipping = afterDiscount >= R.freeShippingMin ? 0 : R.shippingFee;
  const codFee = 0; // no extra charge for Cash on Delivery
  // 🍬 candies (1 = ₹1) pay part of the order; free-shipping stays based on the pre-candy amount
  const candyUsed = req.body.useCandies
    ? candy.redeemable(req.user?.candies, afterDiscount, await candy.rules())
    : 0;
  const total = afterDiscount - candyUsed + shipping + codFee;
  // 💳 Shyfly Pay pays as much of the order as the balance allows. Fully covered → the order is paid on the spot.
  const wantsWallet = !!req.body.useWallet || paymentMethod === "wallet";
  if (wantsWallet && !req.user) throw new ApiError(401, "Please log in to pay with Shyfly Pay");
  const walletUsed = wantsWallet ? Math.min(Math.max(0, Math.floor(req.user.wallet || 0)), total) : 0;
  if (paymentMethod === "wallet" && walletUsed < total)
    throw new ApiError(409, "Your Shyfly Pay balance is not enough for this order. Please review and try again.");
  const due = total - walletUsed; // what is still to be paid by COD / online
  const method = walletUsed > 0 && due === 0 ? "wallet" : paymentMethod;
  if (method === "cod" && due > R.codMax)
    throw new ApiError(
      400,
      `Cash on Delivery is available up to ₹${R.codMax}. Please pay online.`,
    );

  const pin = checkPincode(S, address.pincode);
  if (!pin.serviceable) throw new ApiError(400, pin.reason);
  if (method === "cod" && !S.codEnabled)
    throw new ApiError(
      400,
      "Cash on Delivery is currently unavailable. Please pay online.",
    );

  await reserve(lines);
  let couponTaken = false;
  let candyTaken = 0;
  let candyBalance = null;
  let walletTaken = 0;
  let walletBalance = null;
  try {
    if (coupon) {
      const r = await Coupon.updateOne(
        {
          _id: coupon._id,
          $or: [
            { usageLimit: 0 },
            { $expr: { $lt: ["$usedCount", "$usageLimit"] } },
          ],
        },
        { $inc: { usedCount: 1 } },
      );
      if (!r.modifiedCount)
        throw new ApiError(400, "This coupon has been fully used");
      couponTaken = true;
    }
    const order = new Order({
      user: req.user?._id,
      customer,
      address,
      items: lines,
      subtotal,
      discount,
      couponCode: coupon?.code,
      shipping,
      codFee,
      candyUsed,
      walletUsed,
      total,
      notes,
      eta: { from: pin.from, to: pin.to },
      payment:
        method === "wallet"
          ? { method, status: "paid", paidAt: new Date() }
          : { method, status: "pending" },
      status: method === "wallet" ? "confirmed" : "placed",
      timeline:
        method === "wallet"
          ? [
              { status: "placed", note: "Order placed" },
              { status: "confirmed", note: "Paid with Shyfly Pay" },
            ]
          : [
              {
                status: "placed",
                note:
                  (method === "cod" ? "Order placed (Cash on Delivery)" : "Awaiting payment") +
                  (walletUsed ? ` · ₹${walletUsed} paid with Shyfly Pay, ₹${due} to pay` : ""),
              },
            ],
    });
    await order.validate();

    // 🍬 spend candies atomically — fails if the balance dropped meanwhile (e.g. two tabs)
    if (candyUsed > 0) {
      candyBalance = await candy.take(req.user._id, candyUsed);
      if (candyBalance === null)
        throw new ApiError(
          409,
          "Your candy balance changed. Please review your order and try again.",
        );
      candyTaken = candyUsed;
    }

    // 💳 spend from the wallet atomically — fails if the balance dropped meanwhile (e.g. two tabs)
    if (walletUsed > 0) {
      walletBalance = await wallet.take(req.user._id, walletUsed);
      if (walletBalance === null)
        throw new ApiError(
          409,
          "Your Shyfly Pay balance changed. Please review your order and try again.",
        );
      walletTaken = walletUsed;
    }

    let razorpay;
    if (method === "razorpay") {
      const rzOrder = await rzp().orders.create({
        amount: due * 100,
        currency: "INR",
        receipt: order.orderNumber,
      });
      order.payment.razorpayOrderId = rzOrder.id;
      razorpay = {
        orderId: rzOrder.id,
        amount: rzOrder.amount,
        keyId: process.env.RAZORPAY_KEY_ID,
      };
    }
    await order.save();
    if (candyTaken)
      await candy.log(
        req.user._id,
        -candyTaken,
        "redeem",
        `Used on order ${order.orderNumber}`,
        order,
        candyBalance,
      );
    if (walletTaken)
      await wallet.log(
        req.user._id,
        -walletTaken,
        "spend",
        `Used on order ${order.orderNumber}`,
        order,
        walletBalance,
      );
    if (method === "cod" || method === "wallet") notify.orderPlaced(order, req);
    await saveAddress(req.user, address, customer);
    res
      .status(201)
      .json({ success: true, order: publicOrder(order), razorpay });
  } catch (e) {
    await restock(lines);
    if (couponTaken)
      await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: -1 } });
    if (candyTaken) await candy.give(req.user._id, candyTaken);
    if (walletTaken) await wallet.give(req.user._id, walletTaken);
    throw e;
  }
});

exports.verifyPayment = asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
    req.body;
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "")
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");
  if (!safeEqual(expected, razorpay_signature))
    throw new ApiError(400, "Payment verification failed");
  const order = await Order.findOne({
    "payment.razorpayOrderId": razorpay_order_id,
  });
  if (!order) throw new ApiError(404, "Order not found");
  await markPaid(order, razorpay_payment_id, req);
  res.json({ success: true, order: publicOrder(order) });
});

// mounted with express.raw() in server.js
exports.razorpayWebhook = asyncHandler(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return res.status(200).send("webhook disabled");
  const sig = req.headers["x-razorpay-signature"];
  const expected = crypto
    .createHmac("sha256", secret)
    .update(req.body)
    .digest("hex");
  if (!sig || !safeEqual(expected, sig))
    return res.status(400).send("bad signature");
  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "payment.captured" || event.event === "order.paid") {
    const pay = event.payload?.payment?.entity;
    if (pay?.order_id) {
      const order = await Order.findOne({
        "payment.razorpayOrderId": pay.order_id,
      });
      if (order) await markPaid(order, pay.id, req);
      else await wallet.settleTopup(pay.order_id, pay.id); // 💳 not an order → maybe a wallet top-up
    }
  }
  res.json({ received: true });
});

// release stock of online orders never paid
exports.expireUnpaid = async () => {
  const stale = await Order.find({
    "payment.method": "razorpay",
    "payment.status": "pending",
    status: "placed",
    createdAt: { $lt: new Date(Date.now() - 30 * 60 * 1000) },
  }).limit(50);
  for (const o of stale)
    await cancelAndRestock(o, "Payment not completed in time");
  if (stale.length) console.log(`🧹 Released ${stale.length} unpaid order(s)`);
};

// ── Return eligibility + attached requests ─────────────────────
const OPEN = ["requested", "approved", "received"];
const returnInfo = (order, S, requests) => {
  if (!(S.returnWindowDays > 0)) return { eligible: false };
  if (order.status !== "delivered") return { eligible: false };
  if (requests.some((r) => r.status !== "rejected"))
    return {
      eligible: false,
      reason: OPEN.includes(
        requests.find((r) => r.status !== "rejected").status,
      )
        ? "A return request is in progress"
        : "A return was already processed for this order",
    };
  const at =
    [...order.timeline].reverse().find((t) => t.status === "delivered")?.at ||
    order.updatedAt;
  const until = new Date(new Date(at).getTime() + S.returnWindowDays * 864e5);
  if (until < new Date())
    return {
      eligible: false,
      reason: `The ${S.returnWindowDays}-day return window ended on ${until.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`,
    };
  return { eligible: true, until };
};

const withReturns = async (orders) => {
  const S = await getSettings();
  const reqs = await ReturnRequest.find({
    order: { $in: orders.map((o) => o._id) },
  }).sort({ createdAt: -1 });
  return orders.map((o) => {
    const mine = reqs.filter((r) => String(r.order) === String(o._id));
    const prods = o.items.map((i) => ({
      productId: i.product,
      variantId: i.variantId,
    }));
    return {
      ...publicOrder(o),
      returns: mine.map((r) => ({
        _id: r._id,
        type: r.type,
        status: r.status,
        reason: r.reason,
        comment: r.comment,
        adminNote: r.adminNote,
        refundAmount: r.refundAmount,
        items: r.items,
        history: r.history,
        createdAt: r.createdAt,
      })),
      returnInfo: returnInfo(o, S, mine),
    };
  });
};
exports.withReturns = withReturns;

// ── Customer reads ─────────────────────────────────────────────
exports.track = asyncHandler(async (req, res) => {
  const orderNumber = String(req.query.orderNumber || "")
    .trim()
    .toUpperCase();
  const phone = String(req.query.phone || "")
    .replace(/\D/g, "")
    .slice(-10);
  const order = await Order.findOne({ orderNumber, "customer.phone": phone });
  if (!order) throw new ApiError(404, "No order found with these details");
  res.json({ success: true, order: (await withReturns([order]))[0] });
});

exports.myOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50);
  res.json({ success: true, orders: await withReturns(orders) });
});

exports.cancelOrder = asyncHandler(async (req, res) => {
  const orderNumber = String(req.body.orderNumber || "")
    .trim()
    .toUpperCase();
  const phone = String(req.body.phone || "")
    .replace(/\D/g, "")
    .slice(-10);
  const order = await Order.findOne({ orderNumber, "customer.phone": phone });
  if (!order) throw new ApiError(404, "Order not found");
  if (!["placed", "confirmed"].includes(order.status))
    throw new ApiError(
      400,
      "This order can no longer be cancelled. Please contact us.",
    );
  await cancelAndRestock(order, "Cancelled by customer");
  res.json({ success: true, order: publicOrder(order) });
});

exports.publicOrder = publicOrder;

// ── Invoice access: order number + (secret token from the email/WhatsApp link, OR the phone used at checkout) ──
const findForInvoice = async (q) => {
  const orderNumber = String(q.order || "")
    .trim()
    .toUpperCase();
  const order = await Order.findOne({ orderNumber });
  if (!order) return null;
  const phone = String(q.phone || "")
    .replace(/\D/g, "")
    .slice(-10);
  const t = String(q.t || "");
  const okToken =
    t &&
    order.invoiceToken &&
    t.length === order.invoiceToken.length &&
    crypto2.timingSafeEqual(Buffer.from(t), Buffer.from(order.invoiceToken));
  return okToken || (phone && order.customer.phone === phone) ? order : null;
};

exports.invoiceJson = asyncHandler(async (req, res) => {
  const order = await findForInvoice(req.query);
  if (!order) throw new ApiError(404, "Invoice not found");
  res.json({ success: true, order: publicOrder(order) });
});

exports.invoicePdf = asyncHandler(async (req, res) => {
  const order = await findForInvoice(req.query);
  if (!order) throw new ApiError(404, "Invoice not found");
  const pdf = await notify.pdfFor(order);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="Invoice-${order.orderNumber}.pdf"`,
  );
  res.setHeader("Cache-Control", "private, max-age=60");
  res.send(pdf);
});
