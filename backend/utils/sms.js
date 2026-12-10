// SMS for login OTPs. Pick a provider with SMS_PROVIDER on the server (Render):
//   msg91     → MSG91_AUTH_KEY, MSG91_TEMPLATE_ID            (India, DLT-approved OTP template)
//   fast2sms  → FAST2SMS_API_KEY                             (India, OTP route)
//   twilio    → TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
//   console   → prints the code in the server log (local testing only — never use in production)
// With no provider set, OTP login stays switched off in production (the Login page hides it) and uses `console` in development.
const env = (k) => String(process.env[k] || "").trim();

const providerName = () => {
  const p = env("SMS_PROVIDER").toLowerCase();
  if (p) return p;
  return process.env.NODE_ENV === "production" ? "" : "console";
};

const have = {
  console: () => true,
  msg91: () => !!(env("MSG91_AUTH_KEY") && env("MSG91_TEMPLATE_ID")),
  fast2sms: () => !!env("FAST2SMS_API_KEY"),
  twilio: () => !!(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_FROM")),
};

exports.provider = providerName;
exports.enabled = () => {
  const p = providerName();
  return !!have[p] && have[p]();
};
// the dev "console" provider also hands the code back to the API caller so local testing needs no SMS
exports.isDev = () => providerName() === "console" && process.env.NODE_ENV !== "production";

const post = async (url, opts = {}) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    let data = null;
    try { data = await r.json(); } catch { /* non-JSON body */ }
    return { ok: r.ok, data };
  } finally {
    clearTimeout(timer);
  }
};

const senders = {
  console: async (phone, code) => {
    console.log(`📲 [dev] OTP for +91${phone}: ${code}`);
  },
  msg91: async (phone, code) => {
    const q = new URLSearchParams({
      template_id: env("MSG91_TEMPLATE_ID"), mobile: `91${phone}`, authkey: env("MSG91_AUTH_KEY"), otp: code, otp_expiry: "5",
    });
    const { ok, data } = await post(`https://control.msg91.com/api/v5/otp?${q}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (!ok || (data && data.type === "error")) throw new Error(`MSG91: ${data?.message || "send failed"}`);
  },
  fast2sms: async (phone, code) => {
    const q = new URLSearchParams({ authorization: env("FAST2SMS_API_KEY"), route: "otp", variables_values: code, numbers: phone });
    const { ok, data } = await post(`https://www.fast2sms.com/dev/bulkV2?${q}`, { method: "GET" });
    if (!ok || (data && data.return === false)) throw new Error(`Fast2SMS: ${data?.message || "send failed"}`);
  },
  twilio: async (phone, code) => {
    const sid = env("TWILIO_ACCOUNT_SID");
    const body = new URLSearchParams({ To: `+91${phone}`, From: env("TWILIO_FROM"), Body: `${code} is your Shyfly verification code. It is valid for 5 minutes.` });
    const { ok, data } = await post(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${sid}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    });
    if (!ok) throw new Error(`Twilio: ${data?.message || "send failed"}`);
  },
};

// send `code` to a 10-digit Indian mobile number. Throws if the provider refuses.
exports.sendOtp = async (phone, code) => {
  const p = providerName();
  if (!exports.enabled() || !senders[p]) throw new Error("SMS is not configured");
  await senders[p](phone, code);
};
