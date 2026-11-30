const mongoose = require("mongoose");

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    description: { type: String, default: "" },
    type: { type: String, enum: ["percent", "flat"], required: true },
    value: { type: Number, required: true, min: 1 },
    minOrder: { type: Number, default: 0 },
    maxDiscount: { type: Number, default: 0 },
    startsAt: Date,
    expiresAt: Date,
    usageLimit: { type: Number, default: 0 },
    perUserLimit: { type: Number, default: 0 }, // 0 = unlimited uses per customer
    firstOrderOnly: { type: Boolean, default: false },
    usedCount: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

// ctx (optional, filled by utils/couponContext): { priorCouponUses, priorOrders } for the customer asking
couponSchema.methods.compute = function (subtotal, ctx = {}) {
  if (!this.isActive) return { error: "This coupon is not active" };
  if (this.startsAt && this.startsAt > new Date())
    return { error: "This coupon is not active yet" };
  if (this.expiresAt && this.expiresAt < new Date())
    return { error: "This coupon has expired" };
  if (this.firstOrderOnly && ctx.priorOrders > 0)
    return { error: "This coupon is only for your first order" };
  if (this.perUserLimit && ctx.priorCouponUses >= this.perUserLimit)
    return {
      error:
        this.perUserLimit === 1
          ? "You have already used this coupon"
          : "You have used this coupon the maximum number of times",
    };
  if (this.usageLimit && this.usedCount >= this.usageLimit)
    return { error: "This coupon has been fully used" };
  if (subtotal < this.minOrder)
    return {
      error: `Add items worth ₹${this.minOrder - subtotal} more to use this coupon`,
    };
  let amount =
    this.type === "percent"
      ? Math.round((subtotal * this.value) / 100)
      : this.value;
  if (this.type === "percent" && this.maxDiscount)
    amount = Math.min(amount, this.maxDiscount);
  return { amount: Math.min(amount, subtotal) };
};

module.exports = mongoose.model("Coupon", couponSchema);
