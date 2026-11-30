// Tiny test helpers — no DB needed. Run all tests:  npm test   (Node 18+, uses the built-in test runner)
const path = require("path");
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-test-secret-123456";

// replace a module (e.g. a Mongoose model) with a fake BEFORE the code under test requires it
exports.stub = (rel, exp) => {
  const f = require.resolve(path.join(__dirname, "..", rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exp, children: [], paths: [] };
  return exp;
};

// mimic a Mongoose query chain: await it, or call .select/.sort/.lean/... first
exports.q = (value) => {
  const p = Promise.resolve(value);
  const c = {};
  for (const m of ["select", "sort", "limit", "skip", "lean", "populate"]) c[m] = () => c;
  c.then = (a, b) => p.then(a, b);
  c.catch = (b) => p.catch(b);
  return c;
};

// run an express handler with fake req/res → { status, body, err, res }
exports.run = async (handler, req = {}) => {
  const out = { status: 200, body: undefined, err: null, next: false };
  const res = {
    locals: {},
    headers: {},
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    send(b) { out.body = b; return res; },
    setHeader(k, v) { res.headers[k] = v; },
  };
  out.res = res;
  await handler({ params: {}, query: {}, body: {}, user: { _id: "admin1", name: "Admin", email: "a@x.in" }, headers: {}, ...req }, res, (e) => { out.next = true; out.err = e || null; });
  return out;
};
