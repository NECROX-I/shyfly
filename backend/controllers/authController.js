const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Product = require("../models/Product");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const crypto = require("crypto");
const { normalizeEmail } = require("validator"); // same normalisation signup applies, so login matches what was stored
const mail = require("../utils/email");
const CandyTransaction = require("../models/CandyTransaction");
const candy = require("../utils/candy");

// admins get a shorter session (7 days) than shoppers (30 days)
const sign = (user) =>
  jwt.sign({ id: user._id, tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn:
      user.role === "admin"
        ? process.env.ADMIN_JWT_EXPIRE || "7d"
        : process.env.JWT_EXPIRE || "30d",
  });
const publicUser = (u) => ({
  _id: u._id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  wishlist: u.wishlist,
  addresses: u.addresses,
  candies: u.candies || 0,
  wallet: u.wallet || 0, // 💳 Shyfly Pay balance (₹)
  referralCode: u.referralCode || null,
});
exports.sign = sign;
exports.publicUser = publicUser;

// 🍬 joined on their own → signup bonus · joined with a friend's code → referral bonus each (rules editable in Admin → Candies)
// Shared by email signup and mobile-OTP signup. Returns the bonus the new user received.
const welcome = async (user, referrer) => {
  const rules = await candy.rules();
  let candyBonus;
  if (referrer) {
    candyBonus = rules.referralBonus;
    await candy.credit(user._id, candyBonus, "referral_bonus", `Joined with ${referrer.name.split(" ")[0]}'s code`);
    await candy.credit(referrer._id, rules.referralBonus, "referral_reward", `${user.name.split(" ")[0]} joined with your code`);
  } else {
    candyBonus = rules.signupBonus;
    await candy.credit(user._id, candyBonus, "signup", "Welcome bonus");
  }
  await candy.ensureReferralCode(user);
  return candyBonus;
};
exports.welcome = welcome;

exports.register = asyncHandler(async (req, res) => {
  const { name, email, phone, password } = req.body;
  const refCode = String(req.body.referralCode || "")
    .trim()
    .toUpperCase();
  if (await User.findOne({ email }))
    throw new ApiError(400, "An account with this email already exists");
  if (await User.findOne({ phone }))
    throw new ApiError(
      400,
      "An account with this mobile number already exists",
    );
  // 🍬 referral: a wrong code is rejected up-front so nobody silently loses the bonus
  let referrer = null;
  if (refCode) {
    referrer = await User.findOne({ referralCode: refCode, isActive: true });
    if (!referrer) throw new ApiError(400, "Invalid referral code");
  }
  const user = await User.create({
    name,
    email,
    phone,
    password,
    referredBy: referrer?._id,
  });

  const candyBonus = await welcome(user, referrer);
  const fresh = await User.findById(user._id); // pick up the credited balance
  res.status(201).json({
    success: true,
    token: sign(user),
    user: publicUser(fresh),
    candyBonus,
  });
});

exports.login = asyncHandler(async (req, res) => {
  const { password } = req.body;
  const id = String(req.body.identifier || req.body.email || "").trim();
  const query = id.includes("@")
    ? { email: normalizeEmail(id) || id.toLowerCase() }
    : { phone: id.replace(/\D/g, "").slice(-10) };
  const user = id ? await User.findOne(query).select("+password") : null;
  if (!user || !(await user.matchPassword(password)))
    throw new ApiError(401, "Incorrect email/mobile or password");
  if (!user.isActive) throw new ApiError(401, "This account is deactivated");
  await candy.ensureReferralCode(user); // older accounts get their code on first login
  res.json({ success: true, token: sign(user), user: publicUser(user) });
});

exports.me = asyncHandler(async (req, res) => {
  await candy.ensureReferralCode(req.user);
  res.json({ success: true, user: publicUser(req.user) });
});

// 🍬 wallet: balance, referral code, rules and the last 50 movements
exports.candies = asyncHandler(async (req, res) => {
  await candy.ensureReferralCode(req.user);
  const [fresh, history, referred] = await Promise.all([
    User.findById(req.user._id).select("candies referralCode"),
    CandyTransaction.find({ user: req.user._id })
      .sort("-createdAt")
      .limit(50)
      .lean(),
    User.countDocuments({ referredBy: req.user._id }),
  ]);
  res.json({
    success: true,
    balance: fresh?.candies || 0,
    referralCode: fresh?.referralCode || null,
    referred,
    rules: await candy.rules(),
    history,
  });
});

exports.updateMe = asyncHandler(async (req, res) => {
  const { name, phone, addresses } = req.body;
  if (name) req.user.name = name;
  if (phone !== undefined && phone !== req.user.phone) {
    if (phone && !/^[6-9]\d{9}$/.test(phone))
      throw new ApiError(400, "Enter a valid 10-digit mobile number");
    if (phone && (await User.findOne({ phone, _id: { $ne: req.user._id } })))
      throw new ApiError(
        400,
        "This mobile number is already used by another account",
      );
    req.user.phone = phone;
  }
  if (Array.isArray(addresses)) req.user.addresses = addresses.slice(0, 5);
  await req.user.save();
  await candy.ensureReferralCode(req.user);
  res.json({ success: true, user: publicUser(req.user) });
});

exports.getWishlist = asyncHandler(async (req, res) => {
  const products = await Product.find({
    _id: { $in: req.user.wishlist },
    isActive: true,
  }).populate("category", "name slug");
  res.json({ success: true, products });
});

// replace wishlist with the given product ids (client merges guest + server lists first)
exports.setWishlist = asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 200) : [];
  const valid = await Product.find({ _id: { $in: ids } }).select("_id");
  req.user.wishlist = valid.map((p) => p._id);
  await req.user.save();
  res.json({ success: true, ids: req.user.wishlist });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user._id).select("+password");
  if (!(await user.matchPassword(currentPassword)))
    throw new ApiError(400, "Current password is incorrect");
  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out every other device…
  await user.save();
  res.json({ success: true, token: sign(user) }); // …and hands this device a fresh token
});

const hash = (t) => crypto.createHash("sha256").update(t).digest("hex");

exports.forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email || "")
    .toLowerCase()
    .trim();
  const user = await User.findOne({ email, isActive: true });
  if (user) {
    const token = crypto.randomBytes(32).toString("hex");
    user.resetTokenHash = hash(token);
    user.resetExpires = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();
    const link = `${(process.env.CLIENT_URL || "http://localhost:5173").split(",")[0].trim()}/reset-password?token=${token}&email=${encodeURIComponent(email)}`;
    const sent = await mail.sendPasswordReset(user, link);
    if (!sent)
      console.log(
        `🔑 Password reset link for ${email} (email not configured): ${link}`,
      );
  }
  res.json({
    success: true,
    message: "If an account exists for that email, a reset link has been sent.",
  });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const { email, token, password } = req.body;
  const user = await User.findOne({
    email: String(email || "")
      .toLowerCase()
      .trim(),
  }).select("+resetTokenHash +resetExpires");
  if (
    !user ||
    !user.resetTokenHash ||
    !user.resetExpires ||
    user.resetExpires < new Date() ||
    user.resetTokenHash !== hash(String(token || ""))
  )
    throw new ApiError(400, "This reset link is invalid or has expired");
  user.password = password;
  user.resetTokenHash = undefined;
  user.resetExpires = undefined;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  res.json({ success: true, message: "Password updated. You can log in now." });
});
