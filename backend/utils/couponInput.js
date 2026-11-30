const ApiError = require("./ApiError");

// Turns what the admin form sends into a safe coupon document (only known fields, validated).
// Date-only values ("2026-12-31") mean the whole day in India time: start = 00:00, expiry = 23:59:59 IST.
const IST = "+05:30";
const toDate = (v, end) => {
  if (v === null || v === "" || v === undefined) return null;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))
    return new Date(`${v.trim()}T${end ? "23:59:59.999" : "00:00:00.000"}${IST}`);
  const d = new Date(v);
  if (isNaN(d)) throw new ApiError(400, "Invalid date");
  return d;
};
const int = (v, name, min = 0) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw new ApiError(400, `Invalid ${name}`);
  return Math.floor(n);
};

exports.clean = (b = {}, { partial = false } = {}) => {
  const out = {};
  if (b.code !== undefined || !partial) {
    const code = String(b.code || "").toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9_-]{3,20}$/.test(code))
      throw new ApiError(400, "Coupon code must be 3–20 letters/numbers (no spaces)");
    out.code = code;
  }
  if (b.description !== undefined) out.description = String(b.description).slice(0, 200);
  if (b.type !== undefined || !partial) {
    if (!["percent", "flat"].includes(b.type)) throw new ApiError(400, "Choose percent or flat");
    out.type = b.type;
  }
  if (b.value !== undefined || !partial) {
    out.value = int(b.value, "value", 1);
    if ((out.type || b.type) === "percent" && out.value > 100)
      throw new ApiError(400, "Percent can't be more than 100");
  }
  for (const k of ["minOrder", "maxDiscount", "usageLimit", "perUserLimit"])
    if (b[k] !== undefined) out[k] = b[k] === "" || b[k] === null ? 0 : int(b[k], k);
  if (b.startsAt !== undefined) out.startsAt = toDate(b.startsAt, false);
  if (b.expiresAt !== undefined) out.expiresAt = toDate(b.expiresAt, true);
  if (out.startsAt && out.expiresAt && out.startsAt > out.expiresAt)
    throw new ApiError(400, "Start date is after the expiry date");
  for (const k of ["isActive", "firstOrderOnly"])
    if (b[k] !== undefined) out[k] = !!b[k];
  return out;
};
exports.toDate = toDate;
