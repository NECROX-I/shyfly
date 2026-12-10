const mongoose = require("mongoose");

// An "Add money" attempt. Becomes `paid` exactly once (verify call, webhook or reconcile — whichever comes first) and only then the wallet is credited.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amount: { type: Number, required: true, min: 1 }, // whole ₹
    status: { type: String, enum: ["created", "paid", "failed"], default: "created", index: true },
    razorpayOrderId: { type: String, unique: true, sparse: true },
    razorpayPaymentId: String,
    paidAt: Date,
  },
  { timestamps: true },
);
module.exports = mongoose.model("WalletTopup", schema);
