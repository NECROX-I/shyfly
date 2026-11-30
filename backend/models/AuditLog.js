const mongoose = require("mongoose");

// Who changed what in the admin panel. Written by middleware/audit.js; kept for a year, then removed by MongoDB itself.
const schema = new mongoose.Schema(
  {
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    adminName: String,
    adminEmail: String,
    method: String,
    path: String,
    entity: { type: String, index: true }, // orders, customers, products …
    entityId: String,
    action: String, // e.g. "Updated order", "Adjusted candies"
    summary: { type: String, default: "" },
    body: { type: String, default: "" }, // request body, secrets removed, truncated (kept as text so odd keys are safe)
    ip: String,
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 365 },
  },
  { versionKey: false },
);
module.exports = mongoose.model("AuditLog", schema);
