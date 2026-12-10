const User = require("../models/User");
const WalletTransaction = require("../models/WalletTransaction");
const WalletTopup = require("../models/WalletTopup");

// 💳 Shyfly Pay — a closed-loop store wallet in whole rupees (spend only on Shyfly orders, no cash-out).
// Money in:  top-up through Razorpay (settleTopup) · refunds · admin credit.
// Money out: spend on an order (take) · admin debit.
const num = (v, d) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

// live rules from Settings (S = getSettings() result)
exports.rulesFrom = (S = {}) => ({
  topupEnabled: S.walletTopupEnabled !== false,
  minTopup: Math.max(1, Math.trunc(num(S.walletMinTopup, 100))),
  maxBalance: Math.max(0, Math.trunc(num(S.walletMaxBalance, 10000))),
});
exports.rules = async () => exports.rulesFrom(await require("./settings").getSettings());

// how much a customer can still add: balance + amount must stay ≤ maxBalance
exports.room = (balance, rules) => Math.max(0, rules.maxBalance - Math.floor(Number(balance) || 0));

// never throws: a failed history row must not break checkout
exports.log = async (userId, amount, type, note, order, balanceAfter, paymentId) => {
  try {
    await WalletTransaction.create({
      user: userId, amount, type, note, balanceAfter,
      order: order?._id, orderNumber: order?.orderNumber, paymentId,
    });
  } catch (e) {
    console.error("wallet.log:", e.message);
  }
};

// add money (amount > 0) + history row. Returns the new balance (or null if the user is gone).
exports.credit = async (userId, amount, type, note, order, paymentId) => {
  amount = Math.trunc(Number(amount));
  if (!(amount > 0)) return null;
  const u = await User.findByIdAndUpdate(userId, { $inc: { wallet: amount } }, { new: true }).select("wallet");
  if (!u) return null;
  await exports.log(userId, amount, type, note, order, u.wallet, paymentId);
  return u.wallet;
};

// atomically spend — only succeeds while the balance still covers it. Returns the new balance, or null.
exports.take = async (userId, amount) => {
  const u = await User.findOneAndUpdate(
    { _id: userId, wallet: { $gte: amount } },
    { $inc: { wallet: -amount } },
    { new: true },
  ).select("wallet");
  return u ? u.wallet : null;
};

// undo a take() when the order could not be created (no history row was written yet)
exports.give = (userId, amount) => User.updateOne({ _id: userId }, { $inc: { wallet: amount } });

// Admin adjustment (+ or −). A debit never takes the balance below 0. Returns { balance, applied } or null if the user is gone.
exports.adjust = async (userId, amount, note) => {
  amount = Math.trunc(Number(amount));
  if (!Number.isFinite(amount) || amount === 0) return null;
  if (amount > 0) {
    const bal = await exports.credit(userId, amount, "admin", note || "Added by store");
    return bal === null ? null : { balance: bal, applied: amount };
  }
  const cur = await User.findById(userId).select("wallet");
  if (!cur) return null;
  const takeAmt = Math.min(-amount, cur.wallet || 0);
  if (takeAmt === 0) return { balance: cur.wallet || 0, applied: 0 };
  const bal = await exports.take(userId, takeAmt);
  if (bal === null) return exports.adjust(userId, amount, note); // balance changed meanwhile → recompute
  await exports.log(userId, -takeAmt, "admin", note || "Adjusted by store", null, bal);
  return { balance: bal, applied: -takeAmt };
};

// A top-up was paid (verify call, Razorpay webhook or reconcile — whichever arrives first). Idempotent: credits once.
// Returns { credited, balance } — credited is 0 when it was already settled or is unknown.
exports.settleTopup = async (razorpayOrderId, paymentId) => {
  if (!razorpayOrderId) return { credited: 0 };
  const t = await WalletTopup.findOneAndUpdate(
    { razorpayOrderId, status: "created" },
    { $set: { status: "paid", paidAt: new Date(), razorpayPaymentId: paymentId } },
    { new: true },
  );
  if (!t) return { credited: 0 };
  const balance = await exports.credit(t.user, t.amount, "topup", "Added money", null, paymentId);
  return { credited: t.amount, balance, userId: t.user };
};

// split a refund of `amount` between the wallet and the original payment: the wallet-paid part goes back to the wallet first
// (instant, no gateway fee), whatever is left goes to the original method.
exports.splitRefund = (order, amount) => {
  const walletLeft = Math.max(0, (order.walletUsed || 0) - (order.walletRefunded || 0));
  const toWallet = Math.min(Math.max(0, amount), walletLeft);
  return { toWallet, toOriginal: Math.max(0, amount) - toWallet };
};
