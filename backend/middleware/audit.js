const AuditLog = require("../models/AuditLog");

// Records every successful admin change (POST/PUT/PATCH/DELETE) so the owner can see who did what.
// Controllers can add a human line with:  res.locals.audit = "Adjusted candies +50 (gift)"

const SECRET = /pass|token|secret|otp|hash/i;
const MAX_BODY = 1500;

// body with secrets removed, as short JSON text
exports.redact = (body) => {
  const walk = (v, depth = 0) => {
    if (v === null || typeof v !== "object") return typeof v === "string" && v.length > 300 ? v.slice(0, 300) + "…" : v;
    if (depth > 4) return "…";
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => walk(x, depth + 1));
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, SECRET.test(k) ? "[hidden]" : walk(x, depth + 1)]),
    );
  };
  if (!body || typeof body !== "object" || !Object.keys(body).length) return "";
  let s = JSON.stringify(walk(body));
  if (s.length > MAX_BODY) s = s.slice(0, MAX_BODY) + "…";
  return s;
};

const VERB = { POST: "Created", PUT: "Updated", PATCH: "Updated", DELETE: "Deleted" };
const ONE = { orders: "order", products: "product", categories: "category", coupons: "coupon", customers: "customer", returns: "return request", reviews: "review", messages: "message", admins: "admin", settings: "settings", candies: "candy rules" };

// "/api/admin/customers/65f…/candies" + POST → { entity:"customers", entityId:"65f…", action:"Created customer / candies" }
exports.describe = (method, url) => {
  const path = String(url || "").split("?")[0].replace(/^.*?\/admin\/?/, "");
  const seg = path.split("/").filter(Boolean);
  const entity = seg[0] || "admin";
  const hasId = /^[a-f0-9]{24}$/i.test(seg[1] || "");
  const entityId = hasId ? seg[1] : "";
  const sub = (hasId ? seg[2] : seg[1]) || "";
  let verb = VERB[method] || method;
  if (sub === "refund") verb = "Refunded";
  const noun = ONE[entity] || entity;
  return {
    entity,
    entityId,
    sub,
    action: `${verb} ${noun}${sub && sub !== "refund" ? " · " + sub : ""}`,
  };
};

exports.audit = (req, res, next) => {
  if (!VERB[req.method]) return next();
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    try {
      const { sub, ...d } = exports.describe(req.method, req.originalUrl);
      if (d.entity === "upload" || sub === "upload-image") return; // image uploads aren't worth a log line
      AuditLog.create({
        admin: req.user?._id,
        adminName: req.user?.name,
        adminEmail: req.user?.email,
        method: req.method,
        path: String(req.originalUrl).split("?")[0],
        ...d,
        summary: typeof res.locals.audit === "string" ? res.locals.audit.slice(0, 300) : "",
        body: exports.redact(req.body),
        ip: req.ip,
      }).catch((e) => console.error("audit:", e.message));
    } catch (e) {
      console.error("audit:", e.message);
    }
  });
  next();
};
