const mongoose = require("mongoose");

// Single document (key: 'main'). Fields are intentionally WITHOUT defaults so .env values act as fallback.
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "main", unique: true },
    // money rules
    freeShippingMin: Number,
    shippingFee: Number,
    codFee: Number,
    codMax: Number,
    codEnabled: Boolean,
    onlineEnabled: Boolean,
    // 🍬 candy rules (fall back to the CANDY_* env values when empty)
    candySignupBonus: Number,
    candyReferralBonus: Number,
    candyMaxRedeemPercent: Number,
    // 💳 Shyfly Pay wallet (top-ups can be switched off; spending an existing balance always works)
    walletTopupEnabled: Boolean,
    walletMinTopup: Number,
    walletMaxBalance: Number,
    // where new-order / return / contact alerts are emailed (falls back to ADMIN_NOTIFY_EMAIL)
    notifyEmail: String,
    // delivery promise
    returnWindowDays: Number,
    processingDays: Number,
    deliveryMinDays: Number,
    deliveryMaxDays: Number,
    fastZones: [
      {
        label: String,
        prefix: String,
        minDays: Number,
        maxDays: Number,
        _id: false,
      },
    ],
    blockedPincodes: [String],
    // business / contact (printed on invoices)
    storeName: String,
    businessName: String,
    address: String,
    gstin: String,
    supportPhone: String,
    supportEmail: String,
    whatsapp: String,
    announcements: [String],
    // website content (editable in Admin → Website content)
    heroSlides: [
      {
        eyebrow: String,
        title1: String,
        title2: String,
        sub: String,
        cta: String,
        to: String,
        kind: String,
        image: String,
        imagePublicId: String,
        layout: String, // "circle" (photo inside the round frame) | "full" (photo fills the whole banner)
        _id: false,
      },
    ],
    promoTiles: [
      {
        tag: String,
        label: String,
        sub: String,
        to: String,
        kind: String,
        image: String,
        imagePublicId: String,
        _id: false,
      },
    ],
    specialTiles: {
      newIn: { label: String, image: String, imagePublicId: String },
      sale: { label: String, image: String, imagePublicId: String },
    },
    social: { instagram: String, facebook: String, youtube: String },
    about: { heading: String, intro: String, story: String },
    policies: {
      shipping: String,
      returns: String,
      privacy: String,
      terms: String,
    },
    footerTagline: String,
  },
  { timestamps: true },
);

module.exports = mongoose.model("Settings", settingsSchema);
