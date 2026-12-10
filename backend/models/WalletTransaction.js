const mongoose = require("mongoose");

// Shyfly Pay ledger — one row per rupee movement. User.wallet is the live balance (₹); this is the history.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amount: { type: Number, required: true }, // + added / refunded, − spent
    balanceAfter: Number,
    type: { type: String, enum: ["topup", "spend", "refund", "admin"], required: true },
    note: { type: String, default: "" },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    orderNumber: String,
    paymentId: String, // Razorpay payment id for top-ups
  },
  { timestamps: true },
);
schema.index({ user: 1, createdAt: -1 });
module.exports = mongoose.model("WalletTransaction", schema);
