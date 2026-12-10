const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const OtpCode = require("../models/OtpCode");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const sms = require("../utils/sms");
const candy = require("../utils/candy");
const { sign, publicUser, welcome } = require("./authController");

const TTL_MS = 5 * 60 * 1000; // code is valid for 5 minutes
const RESEND_MS = 30 * 1000; // at least 30 s between codes
const HOURLY_MAX = 5; // codes per number per hour
const MAX_TRIES = 5; // wrong guesses before the code is burnt

const hashCode = (phone, code) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET || "").update(`${phone}:${code}`).digest("hex");
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const cleanPhone = (v) => String(v || "").replace(/\D/g, "").slice(-10);

// POST /api/auth/otp/send { phone }
exports.send = asyncHandler(async (req, res) => {
  if (!sms.enabled()) throw new ApiError(503, "Mobile OTP login is not available right now. Please use your email and password.");
  const phone = cleanPhone(req.body.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new ApiError(400, "Enter a valid 10-digit mobile number");

  const now = Date.now();
  const prev = await OtpCode.findOne({ phone });
  let sendsThisHour = 1;
  let hourStart = new Date(now);
  if (prev) {
    const wait = RESEND_MS - (now - prev.sentAt.getTime());
    if (wait > 0) throw new ApiError(429, `Please wait ${Math.ceil(wait / 1000)} seconds before asking for a new code`);
    if (now - prev.hourStart.getTime() < 60 * 60 * 1000) {
      if (prev.sendsThisHour >= HOURLY_MAX) throw new ApiError(429, "Too many codes requested for this number. Please try again in an hour.");
      sendsThisHour = prev.sendsThisHour + 1;
      hourStart = prev.hourStart;
    }
  }

  const code = String(crypto.randomInt(100000, 1000000));
  await OtpCode.findOneAndUpdate(
    { phone },
    { phone, codeHash: hashCode(phone, code), expiresAt: new Date(now + TTL_MS), attempts: 0, sentAt: new Date(now), sendsThisHour, hourStart },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  try {
    await sms.sendOtp(phone, code);
  } catch (e) {
    console.error("OTP send failed:", e.message);
    await OtpCode.deleteOne({ phone }); // don't make them wait out the cool-down for a code that never left
    throw new ApiError(502, "We couldn't send the code. Please try again in a moment.");
  }
  res.json({ success: true, message: "Code sent", resendIn: RESEND_MS / 1000, ...(sms.isDev() ? { devOtp: code } : {}) });
});

// POST /api/auth/otp/verify { phone, code }
// → existing account: { token, user }   → new number: { newUser: true, signupToken } (then /otp/complete with name + email)
exports.verify = asyncHandler(async (req, res) => {
  const phone = cleanPhone(req.body.phone);
  const code = String(req.body.code || "").replace(/\D/g, "");
  if (!/^[6-9]\d{9}$/.test(phone) || code.length !== 6) throw new ApiError(400, "Enter the 6-digit code");

  const row = await OtpCode.findOne({ phone });
  if (!row || row.expiresAt.getTime() < Date.now()) throw new ApiError(400, "This code has expired. Please ask for a new one.");
  if (row.attempts >= MAX_TRIES) {
    await OtpCode.deleteOne({ phone });
    throw new ApiError(429, "Too many wrong tries. Please ask for a new code.");
  }
  if (!same(hashCode(phone, code), row.codeHash)) {
    // count the miss atomically so parallel guesses can't dodge the limit
    const upd = await OtpCode.findOneAndUpdate({ phone }, { $inc: { attempts: 1 } }, { new: true });
    const left = Math.max(0, MAX_TRIES - (upd?.attempts || MAX_TRIES));
    if (!left) await OtpCode.deleteOne({ phone });
    throw new ApiError(400, left ? `Incorrect code — ${left} ${left === 1 ? "try" : "tries"} left` : "Incorrect code. Please ask for a new one.");
  }
  await OtpCode.deleteOne({ phone }); // single use

  const user = await User.findOne({ phone });
  if (user) {
    if (!user.isActive) throw new ApiError(401, "This account is deactivated");
    await candy.ensureReferralCode(user);
    return res.json({ success: true, token: sign(user), user: publicUser(user) });
  }
  const signupToken = jwt.sign({ phone, purpose: "otp-signup" }, process.env.JWT_SECRET, { expiresIn: "15m" });
  res.json({ success: true, newUser: true, signupToken });
});

// POST /api/auth/otp/complete { signupToken, name, email, referralCode? } — creates the account for a verified new number
exports.complete = asyncHandler(async (req, res) => {
  let phone;
  try {
    const d = jwt.verify(String(req.body.signupToken || ""), process.env.JWT_SECRET);
    if (d.purpose !== "otp-signup" || !/^[6-9]\d{9}$/.test(d.phone || "")) throw new Error("bad token");
    phone = d.phone;
  } catch {
    throw new ApiError(400, "Your verification has expired. Please start again.");
  }
  const { name, email } = req.body;
  if (await User.findOne({ phone })) throw new ApiError(400, "An account with this mobile number already exists. Please log in.");
  if (await User.findOne({ email }))
    throw new ApiError(400, "An account with this email already exists. Log in with your password, or use a different email.");

  const refCode = String(req.body.referralCode || "").trim().toUpperCase();
  let referrer = null;
  if (refCode) {
    referrer = await User.findOne({ referralCode: refCode, isActive: true });
    if (!referrer) throw new ApiError(400, "Invalid referral code");
  }
  // OTP accounts have no password yet — a random one keeps the field valid; they can set one any time via "Forgot password"
  const user = await User.create({ name, email, phone, password: crypto.randomBytes(18).toString("hex"), referredBy: referrer?._id });
  const candyBonus = await welcome(user, referrer);
  const fresh = await User.findById(user._id);
  res.status(201).json({ success: true, token: sign(user), user: publicUser(fresh), candyBonus });
});
