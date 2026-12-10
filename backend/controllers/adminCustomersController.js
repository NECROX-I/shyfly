const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { normalizeEmail, isEmail } = require("validator");
const User = require("../models/User");
const Order = require("../models/Order");
const Review = require("../models/Review");
const CandyTransaction = require("../models/CandyTransaction");
const WalletTransaction = require("../models/WalletTransaction");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { escapeRegex } = require("../utils/pricing");
const candy = require("../utils/candy");
const wallet = require("../utils/wallet");
const mail = require("../utils/email");
const reviewsUtil = require("../utils/reviews");

const PAGE = 25;
const LIVE = { $nin: ["cancelled", "returned"] };
const csvEsc = (v) => {
  v = v === undefined || v === null ? "" : String(v);
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};
const idFilter = (id) => ({ _id: id, role: "customer" });

// ── list (registered customers, or guest buyers grouped by phone) ──
exports.list = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const q = String(req.query.q || "").trim();

  if (req.query.type === "guest") {
    // people who ordered without an account — grouped by phone number
    const match = { $or: [{ user: null }, { user: { $exists: false } }] };
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      match.$and = [{ $or: [{ "customer.name": rx }, { "customer.phone": rx }, { "customer.email": rx }] }];
    }
    const group = [
      { $match: match },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: "$customer.phone",
          name: { $last: "$customer.name" },
          email: { $last: "$customer.email" },
          orders: { $sum: 1 },
          spent: { $sum: { $cond: [{ $in: ["$status", ["cancelled", "returned"]] }, 0, "$total"] } },
          lastOrderAt: { $max: "$createdAt" },
          firstOrderAt: { $min: "$createdAt" },
        },
      },
    ];
    const [rows, count] = await Promise.all([
      Order.aggregate([...group, { $sort: { lastOrderAt: -1 } }, { $skip: (page - 1) * PAGE }, { $limit: PAGE }]),
      Order.aggregate([...group, { $count: "n" }]),
    ]);
    const total = count[0]?.n || 0;
    return res.json({
      success: true,
      type: "guest",
      customers: rows.map((r) => ({ ...r, phone: r._id, guest: true })),
      total,
      pages: Math.ceil(total / PAGE),
      page,
    });
  }

  const match = { role: "customer" };
  if (req.query.status === "active") match.isActive = true;
  if (req.query.status === "blocked") match.isActive = false;
  if (req.query.candies === "has") match.candies = { $gt: 0 };
  if (req.query.wallet === "has") match.wallet = { $gt: 0 };
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    match.$or = [{ name: rx }, { email: rx }, { phone: rx }, { referralCode: rx }];
  }
  const sort = { recent: { createdAt: -1 }, candies: { candies: -1, createdAt: -1 }, wallet: { wallet: -1, createdAt: -1 }, name: { name: 1 } }[req.query.sort] || { createdAt: -1 };
  const [users, total, blocked, circ] = await Promise.all([
    User.find(match)
      .sort(sort)
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .select("name email phone createdAt isActive candies wallet referralCode adminNote"),
    User.countDocuments(match),
    User.countDocuments({ role: "customer", isActive: false }),
    User.aggregate([{ $match: { role: "customer" } }, { $group: { _id: null, candies: { $sum: "$candies" }, wallet: { $sum: "$wallet" }, n: { $sum: 1 } } }]),
  ]);
  const spend = users.length
    ? await Order.aggregate([
        { $match: { user: { $in: users.map((u) => u._id) }, status: LIVE } },
        { $group: { _id: "$user", orders: { $sum: 1 }, spent: { $sum: "$total" }, last: { $max: "$createdAt" } } },
      ])
    : [];
  const m = Object.fromEntries(spend.map((s) => [String(s._id), s]));
  res.json({
    success: true,
    type: "registered",
    customers: users.map((u) => ({
      ...u.toObject(),
      orders: m[String(u._id)]?.orders || 0,
      spent: m[String(u._id)]?.spent || 0,
      lastOrderAt: m[String(u._id)]?.last || null,
    })),
    total,
    pages: Math.ceil(total / PAGE),
    page,
    summary: { all: circ[0]?.n || 0, blocked, candiesInCirculation: circ[0]?.candies || 0, walletBalances: circ[0]?.wallet || 0 },
  });
});

// ── one customer: profile, orders, candy history, referrals ──
exports.get = asyncHandler(async (req, res) => {
  const user = await User.findOne(idFilter(req.params.id)).select("-password");
  if (!user) throw new ApiError(404, "Customer not found");
  const [orders, totals, ledger, referrals, referrer, reviewCount, walletLedger] = await Promise.all([
    Order.find({ user: user._id })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("orderNumber status total createdAt payment.method payment.status items.qty candyUsed walletUsed"),
    Order.aggregate([
      { $match: { user: user._id, status: LIVE } },
      { $group: { _id: null, orders: { $sum: 1 }, spent: { $sum: "$total" } } },
    ]),
    CandyTransaction.find({ user: user._id }).sort({ createdAt: -1 }).limit(50).lean(),
    User.find({ referredBy: user._id }).sort({ createdAt: -1 }).limit(50).select("name createdAt"),
    user.referredBy ? User.findById(user.referredBy).select("name email") : null,
    Review.countDocuments({ user: user._id }),
    WalletTransaction.find({ user: user._id }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  res.json({
    success: true,
    customer: user,
    orders,
    totals: { orders: totals[0]?.orders || 0, spent: totals[0]?.spent || 0 },
    ledger,
    walletLedger,
    referrals,
    referrer,
    reviewCount,
  });
});

// ── edit: details, block/unblock, set a new password, sign out everywhere, private note ──
exports.update = asyncHandler(async (req, res) => {
  const u = await User.findOne(idFilter(req.params.id)).select("+password");
  if (!u) throw new ApiError(404, "Customer not found");
  const b = req.body;
  const changes = [];
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name || name.length > 80) throw new ApiError(400, "Enter a name (max 80 characters)");
    if (name !== u.name) changes.push("name");
    u.name = name;
  }
  if (b.email !== undefined) {
    const raw = String(b.email).trim();
    if (!isEmail(raw)) throw new ApiError(400, "Enter a valid email");
    const email = normalizeEmail(raw) || raw.toLowerCase();
    if (email !== u.email) {
      if (await User.exists({ email, _id: { $ne: u._id } }))
        throw new ApiError(400, "This email is used by another account");
      u.email = email;
      changes.push("email");
    }
  }
  if (b.phone !== undefined) {
    const phone = String(b.phone).replace(/\D/g, "").slice(-10);
    if (phone && !/^[6-9]\d{9}$/.test(phone)) throw new ApiError(400, "Enter a valid 10-digit mobile number");
    if (phone && phone !== u.phone && (await User.exists({ phone, _id: { $ne: u._id } })))
      throw new ApiError(400, "This mobile number is used by another account");
    if (phone !== u.phone) changes.push("phone");
    u.phone = phone;
  }
  if (b.adminNote !== undefined) {
    u.adminNote = String(b.adminNote).slice(0, 500);
    changes.push("note");
  }
  let signOut = !!b.logoutAll;
  if (typeof b.isActive === "boolean" && b.isActive !== u.isActive) {
    u.isActive = b.isActive;
    changes.push(b.isActive ? "unblocked" : "blocked");
    if (!b.isActive) signOut = true;
  }
  if (b.password) {
    if (String(b.password).length < 8) throw new ApiError(400, "Password must be at least 8 characters");
    u.password = String(b.password);
    changes.push("password reset");
    signOut = true;
  }
  if (signOut) {
    u.tokenVersion = (u.tokenVersion || 0) + 1;
    if (b.logoutAll) changes.push("signed out everywhere");
  }
  await u.save();
  res.locals.audit = `${u.email}: ${changes.join(", ") || "no change"}`;
  const out = u.toObject();
  delete out.password;
  res.json({ success: true, customer: out });
});

// ── give / take candies ──
exports.adjustCandies = asyncHandler(async (req, res) => {
  const amount = Math.trunc(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, "Enter a candy amount (use − to take away)");
  if (Math.abs(amount) > 100000) throw new ApiError(400, "That is too many candies at once");
  const reason = String(req.body.reason || "").trim().slice(0, 120);
  const u = await User.findOne(idFilter(req.params.id)).select("name email");
  if (!u) throw new ApiError(404, "Customer not found");
  const r = await candy.adjust(u._id, amount, reason ? `Store: ${reason}` : "Adjusted by store");
  if (!r) throw new ApiError(400, "Could not change candies");
  if (r.applied === 0) throw new ApiError(400, "This customer has no candies to take");
  res.locals.audit = `${u.email}: ${r.applied > 0 ? "+" : ""}${r.applied} candies${reason ? ` (${reason})` : ""} → balance ${r.balance}`;
  res.json({ success: true, balance: r.balance, applied: r.applied });
});

// ── add / deduct Shyfly Pay money (store credit, goodwill, correcting a mistake) ──
exports.adjustWallet = asyncHandler(async (req, res) => {
  const amount = Math.trunc(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, "Enter an amount in ₹ (use − to deduct)");
  if (Math.abs(amount) > 100000) throw new ApiError(400, "That is too much to change at once (max ₹1,00,000)");
  const reason = String(req.body.reason || "").trim().slice(0, 120);
  const u = await User.findOne(idFilter(req.params.id)).select("name email");
  if (!u) throw new ApiError(404, "Customer not found");
  const r = await wallet.adjust(u._id, amount, reason ? `Store: ${reason}` : amount > 0 ? "Added by store" : "Adjusted by store");
  if (!r) throw new ApiError(400, "Could not change the wallet");
  if (r.applied === 0) throw new ApiError(400, "This customer's wallet is empty");
  res.locals.audit = `${u.email}: ${r.applied > 0 ? "+" : "−"}₹${Math.abs(r.applied)} Shyfly Pay${reason ? ` (${reason})` : ""} → balance ₹${r.balance}`;
  res.json({ success: true, balance: r.balance, applied: r.applied });
});

// ── password reset link (admin can send it over WhatsApp, and it is emailed when email is set up) ──
exports.resetLink = asyncHandler(async (req, res) => {
  const u = await User.findOne(idFilter(req.params.id)).select("+resetTokenHash +resetExpires");
  if (!u) throw new ApiError(404, "Customer not found");
  const token = crypto.randomBytes(32).toString("hex");
  u.resetTokenHash = crypto.createHash("sha256").update(token).digest("hex");
  u.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
  await u.save();
  const link = `${(process.env.CLIENT_URL || "http://localhost:5173").split(",")[0].trim().replace(/\/$/, "")}/reset-password?token=${token}&email=${encodeURIComponent(u.email)}`;
  const emailed = await mail.sendPasswordReset(u, link).catch(() => false);
  res.locals.audit = `${u.email}: reset link created${emailed ? " and emailed" : ""}`;
  res.json({ success: true, link, emailed: !!emailed, expiresInMinutes: 60 });
});

// ── delete: customers with orders are anonymised (orders/invoices stay for accounts), others are removed ──
exports.remove = asyncHandler(async (req, res) => {
  const u = await User.findOne(idFilter(req.params.id)).select("email wallet");
  if (!u) throw new ApiError(404, "Customer not found");
  if ((u.wallet || 0) > 0)
    throw new ApiError(400, `This customer still has ₹${u.wallet} in Shyfly Pay. Deduct it first (and settle it with them) before deleting the account.`);
  const hasOrders = await Order.exists({ user: u._id });
  const productIds = (await Review.find({ user: u._id }).select("product").lean()).map((r) => r.product);
  if (hasOrders) {
    await User.updateOne(
      { _id: u._id },
      {
        $set: {
          name: "Deleted customer",
          email: `deleted-${u._id}@deleted.invalid`,
          phone: "",
          isActive: false,
          candies: 0,
          wishlist: [],
          addresses: [],
          adminNote: "",
          password: await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10),
        },
        $inc: { tokenVersion: 1 }, // signs out any device still logged in
        $unset: { referralCode: 1, resetTokenHash: 1, resetExpires: 1 },
      },
    );
    await Review.updateMany({ user: u._id }, { $set: { name: "Deleted customer" } });
    await CandyTransaction.deleteMany({ user: u._id });
    // Shyfly Pay history is money movement (top-ups, refunds) — kept for the accounts; it carries no personal details
  } else {
    await Review.deleteMany({ user: u._id });
    await CandyTransaction.deleteMany({ user: u._id });
    await WalletTransaction.deleteMany({ user: u._id });
    await User.deleteOne({ _id: u._id });
    for (const p of new Set(productIds.map(String))) await reviewsUtil.recompute(p);
  }
  res.locals.audit = `${u.email}: ${hasOrders ? "anonymised (has orders)" : "deleted"}`;
  res.json({ success: true, mode: hasOrders ? "anonymised" : "deleted" });
});

// ── CSV of all registered customers ──
exports.exportCsv = asyncHandler(async (req, res) => {
  const users = await User.find({ role: "customer" }).sort({ createdAt: -1 }).limit(50000).lean();
  const spend = await Order.aggregate([
    { $match: { user: { $ne: null }, status: LIVE } },
    { $group: { _id: "$user", orders: { $sum: 1 }, spent: { $sum: "$total" } } },
  ]);
  const m = Object.fromEntries(spend.map((s) => [String(s._id), s]));
  const head = ["Name", "Email", "Phone", "Joined", "Status", "Orders", "Spent", "Candies", "Shyfly Pay ₹", "Referral code", "Note"];
  const rows = users.map((u) =>
    [
      u.name,
      u.email,
      u.phone,
      new Date(u.createdAt).toISOString().slice(0, 10),
      u.isActive ? "Active" : "Blocked",
      m[String(u._id)]?.orders || 0,
      m[String(u._id)]?.spent || 0,
      u.candies || 0,
      u.wallet || 0,
      u.referralCode,
      u.adminNote,
    ]
      .map(csvEsc)
      .join(","),
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="shyfly-customers-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send("﻿" + [head.join(","), ...rows].join("\n"));
});
