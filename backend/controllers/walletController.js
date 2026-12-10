const crypto = require("crypto");
const User = require("../models/User");
const WalletTransaction = require("../models/WalletTransaction");
const WalletTopup = require("../models/WalletTopup");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const wallet = require("../utils/wallet");
const { getSettings } = require("../utils/settings");
const { rzp, rzpEnabled } = require("./orderController");

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// A customer may have paid and then closed the tab before we heard back. Ask Razorpay about their recent open
// top-ups and settle the paid ones. Best-effort — never breaks the wallet screen.
exports.reconcile = async (userId) => {
  if (!rzpEnabled()) return 0;
  let credited = 0;
  try {
    const open = await WalletTopup.find({
      user: userId,
      status: "created",
      createdAt: { $gt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
    })
      .sort({ createdAt: -1 })
      .limit(5);
    for (const t of open) {
      const r = await rzp().orders.fetchPayments(t.razorpayOrderId);
      const paid = (r.items || []).find((p) => p.status === "captured");
      if (paid) credited += (await wallet.settleTopup(t.razorpayOrderId, paid.id)).credited || 0;
    }
  } catch (e) {
    console.error("wallet.reconcile:", e?.error?.description || e.message);
  }
  return credited;
};

const view = async (userId) => {
  const S = await getSettings();
  const rules = wallet.rulesFrom(S);
  const [u, history] = await Promise.all([
    User.findById(userId).select("wallet"),
    WalletTransaction.find({ user: userId }).sort({ createdAt: -1 }).limit(50).lean(),
  ]);
  const balance = u?.wallet || 0;
  const online = rzpEnabled() && S.onlineEnabled !== false;
  return {
    success: true,
    balance,
    history,
    rules: { ...rules, room: wallet.room(balance, rules), canTopup: rules.topupEnabled && online },
  };
};

// GET /api/wallet — balance, rules and the last 50 movements
exports.get = asyncHandler(async (req, res) => {
  await exports.reconcile(req.user._id);
  res.json(await view(req.user._id));
});

// POST /api/wallet/topup { amount } → a Razorpay order the browser opens
exports.topup = asyncHandler(async (req, res) => {
  const S = await getSettings();
  const rules = wallet.rulesFrom(S);
  if (!rzpEnabled() || S.onlineEnabled === false)
    throw new ApiError(400, "Adding money is not available right now.");
  if (!rules.topupEnabled) throw new ApiError(400, "Adding money to Shyfly Pay is switched off right now.");
  const amount = Number(req.body.amount);
  if (!Number.isInteger(amount) || amount < 1) throw new ApiError(400, "Enter a whole-rupee amount");
  if (amount < rules.minTopup) throw new ApiError(400, `The minimum you can add is ₹${rules.minTopup}`);
  const fresh = await User.findById(req.user._id).select("wallet");
  const room = wallet.room(fresh?.wallet, rules);
  if (amount > room)
    throw new ApiError(400, room > 0 ? `You can add at most ₹${room} right now (wallet limit ₹${rules.maxBalance})` : `Your wallet is full (limit ₹${rules.maxBalance})`);

  let rzOrder;
  try {
    rzOrder = await rzp().orders.create({
      amount: amount * 100,
      currency: "INR",
      receipt: `WT-${Date.now().toString(36)}`.slice(0, 40),
      notes: { type: "wallet_topup", user: String(req.user._id) },
    });
  } catch (e) {
    throw new ApiError(502, e?.error?.description || "Could not start the payment. Please try again.");
  }
  await WalletTopup.create({ user: req.user._id, amount, razorpayOrderId: rzOrder.id });
  res.status(201).json({
    success: true,
    razorpay: { orderId: rzOrder.id, amount: rzOrder.amount, keyId: process.env.RAZORPAY_KEY_ID },
  });
});

// POST /api/wallet/topup/verify { razorpay_* } → credit the wallet (once)
exports.verify = asyncHandler(async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "")
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");
  if (!safeEqual(expected, razorpay_signature)) throw new ApiError(400, "Payment verification failed");
  const t = await WalletTopup.findOne({ razorpayOrderId: razorpay_order_id, user: req.user._id });
  if (!t) throw new ApiError(404, "Top-up not found");
  const r = await wallet.settleTopup(razorpay_order_id, razorpay_payment_id);
  const fresh = await User.findById(req.user._id).select("wallet");
  res.json({ success: true, credited: r.credited || 0, balance: fresh?.wallet || 0 });
});
