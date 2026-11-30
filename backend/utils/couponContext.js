const Order = require("../models/Order");

// How often has this customer (account or phone number) already used a coupon / ordered at all?
// Feeds Coupon#compute(subtotal, ctx). Cancelled/returned orders don't count — the coupon use is "given back".
exports.build = async (coupon, { userId, phone } = {}) => {
  if (!coupon || (!coupon.perUserLimit && !coupon.firstOrderOnly)) return {};
  const who = [];
  if (userId) who.push({ user: userId });
  const p = String(phone || "").replace(/\D/g, "").slice(-10);
  if (p.length === 10) who.push({ "customer.phone": p });
  if (!who.length) return {}; // anonymous check — enforced again at checkout when the phone is known
  const live = { status: { $nin: ["cancelled", "returned"] }, $or: who };
  const [priorCouponUses, priorOrders] = await Promise.all([
    coupon.perUserLimit
      ? Order.countDocuments({ ...live, couponCode: coupon.code })
      : 0,
    coupon.firstOrderOnly ? Order.countDocuments(live) : 0,
  ]);
  return { priorCouponUses, priorOrders };
};
