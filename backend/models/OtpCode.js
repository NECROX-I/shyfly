const mongoose = require("mongoose");

// One live OTP per mobile number. Only a hash of the code is stored; the row disappears by itself (TTL) shortly after it expires.
const schema = new mongoose.Schema(
  {
    phone: { type: String, required: true, unique: true }, // 10 digits
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 600 } }, // deleted 10 min after expiry
    attempts: { type: Number, default: 0 }, // wrong guesses
    sentAt: { type: Date, default: Date.now }, // last send → resend cool-down
    sendsThisHour: { type: Number, default: 1 },
    hourStart: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
module.exports = mongoose.model("OtpCode", schema);
