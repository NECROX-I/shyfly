const mongoose = require("mongoose");
const User = require("../models/User");
const Review = require("../models/Review");
const AuditLog = require("../models/AuditLog");
const CandyTransaction = require("../models/CandyTransaction");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { escapeRegex } = require("../utils/pricing");
const candy = require("../utils/candy");
const reviewsUtil = require("../utils/reviews");
const { toDate } = require("../utils/couponInput");

const oid = (v) => (mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(String(v)) : null);
const dayRange = (from, to) => {
  const r = {};
  if (from) r.$gte = toDate(String(from), false);
  if (to) r.$lte = toDate(String(to), true);
  return Object.keys(r).length ? r : null;
};

// ── 🍬 Candies: totals, who holds the most, latest movements, current rules ──
exports.candies = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 30;
  const match = {};
  if (req.query.type) match.type = String(req.query.type);
  if (oid(req.query.user)) match.user = oid(req.query.user);
  const [byType, holders, circ, rows, total, rules] = await Promise.all([
    CandyTransaction.aggregate([
      { $group: { _id: "$type", amount: { $sum: "$amount" }, n: { $sum: 1 } } },
    ]),
    User.find({ role: "customer", candies: { $gt: 0 } })
      .sort({ candies: -1 })
      .limit(10)
      .select("name email phone candies"),
    User.aggregate([
      { $match: { role: "customer" } },
      { $group: { _id: null, candies: { $sum: "$candies" }, holders: { $sum: { $cond: [{ $gt: ["$candies", 0] }, 1, 0] } } } },
    ]),
    CandyTransaction.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("user", "name email phone")
      .lean(),
    CandyTransaction.countDocuments(match),
    candy.rules(),
  ]);
  const t = Object.fromEntries(byType.map((x) => [x._id, x]));
  const earned = byType.filter((x) => x.amount > 0).reduce((s, x) => s + x.amount, 0);
  const spent = byType.filter((x) => x.amount < 0).reduce((s, x) => s - x.amount, 0);
  res.json({
    success: true,
    summary: {
      inCirculation: circ[0]?.candies || 0,
      holders: circ[0]?.holders || 0,
      earned,
      spent,
      rupeeValue: (circ[0]?.candies || 0) * rules.rate, // what the store would "owe" if all were redeemed
    },
    byType: t,
    holders,
    rules,
    defaults: candy.RULES,
    transactions: rows,
    total,
    pages: Math.ceil(total / limit),
    page,
  });
});

// ── Reviews ──
exports.listReviews = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 20;
  const match = {};
  if (oid(req.query.product)) match.product = oid(req.query.product);
  if (oid(req.query.user)) match.user = oid(req.query.user);
  if (req.query.rating) match.rating = Number(req.query.rating);
  if (req.query.hidden === "true") match.isHidden = true;
  if (req.query.hidden === "false") match.isHidden = { $ne: true };
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
    match.$or = [{ name: rx }, { title: rx }, { comment: rx }];
  }
  const [reviews, total, hiddenCount] = await Promise.all([
    Review.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("product", "name slug images")
      .lean(),
    Review.countDocuments(match),
    Review.countDocuments({ isHidden: true }),
  ]);
  res.json({
    success: true,
    reviews: reviews.map((r) => ({ ...r, product: r.product && { _id: r.product._id, name: r.product.name, slug: r.product.slug, image: r.product.images?.[0]?.url || "" } })),
    total,
    pages: Math.ceil(total / limit),
    page,
    hiddenCount,
  });
});

exports.updateReview = asyncHandler(async (req, res) => {
  if (typeof req.body.isHidden !== "boolean") throw new ApiError(400, "Nothing to change");
  const r = await Review.findByIdAndUpdate(req.params.id, { $set: { isHidden: req.body.isHidden } }, { new: true });
  if (!r) throw new ApiError(404, "Review not found");
  const rating = await reviewsUtil.recompute(r.product);
  res.locals.audit = `${r.isHidden ? "Hid" : "Showed"} review by ${r.name} (${r.rating}★)`;
  res.json({ success: true, review: r, rating });
});

exports.deleteReview = asyncHandler(async (req, res) => {
  const r = await Review.findByIdAndDelete(req.params.id);
  if (!r) throw new ApiError(404, "Review not found");
  const rating = await reviewsUtil.recompute(r.product);
  res.locals.audit = `Deleted review by ${r.name} (${r.rating}★)`;
  res.json({ success: true, rating });
});

// ── Activity log ──
exports.audit = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 30;
  const match = {};
  if (req.query.entity) match.entity = String(req.query.entity);
  if (oid(req.query.admin)) match.admin = oid(req.query.admin);
  if (req.query.entityId) match.entityId = String(req.query.entityId);
  const range = dayRange(req.query.from, req.query.to);
  if (range) match.createdAt = range;
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
    match.$or = [{ summary: rx }, { action: rx }, { adminName: rx }, { adminEmail: rx }];
  }
  const [logs, total, entities] = await Promise.all([
    AuditLog.find(match)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(match),
    AuditLog.distinct("entity"),
  ]);
  res.json({ success: true, logs, total, pages: Math.ceil(total / limit), page, entities: entities.sort() });
});
