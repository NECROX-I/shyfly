const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q, run } = require("./helpers");

// ── fakes ──────────────────────────────────────────────────────
let stored = null; // the Settings document as it is in the "database"
let failSave = false;
const destroyed = [];
const saves = [];
stub("config/cloudinary", { destroy: async (id) => destroyed.push(id), isConfigured: true, upload: {}, uploadBuffer: async () => ({}), SQUARE_TX: [] });
stub("utils/email", { emailEnabled: () => false, notifyTo: async () => "" });
stub("utils/notify", { orderPlaced: async () => {} });
stub("models/Product", { find: () => q([]), countDocuments: async () => 0, aggregate: async () => [] });
stub("models/User", { findOne: () => q(null) });
stub("models/Order", { STATUSES: [] });
stub("models/Settings", {
  findOne: () => q(stored),
  findOneAndUpdate: async (_f, u) => {
    if (failSave) throw new Error("db down");
    const before = stored;
    saves.push(u.$set);
    stored = { ...(stored || {}), ...u.$set };
    return before;
  },
});
const ctl = require("../controllers/adminController");
const misc = require("../controllers/miscController");

const save = (body) => run(ctl.updateSettings, { body });
const reset = (doc = null) => { stored = doc; failSave = false; destroyed.length = 0; saves.length = 0; require("../utils/settings").invalidate(); };
const tile = (o = {}) => ({ tag: "Hot", label: "Festive jhumkas", sub: "Weekly offers", to: "/shop/ornaments", kind: "ornaments", ...o });
const slide = (o = {}) => ({ eyebrow: "", title1: "Diwali", title2: "sale", sub: "", cta: "Shop", to: "/shop?sale=true", kind: "ornaments", ...o });

test("promo tiles: up to 6, photo + id + the small line are kept, a tile without a headline is dropped", async () => {
  reset();
  const tiles = Array.from({ length: 8 }, (_, i) => tile({ label: `T${i}`, image: i === 0 ? "https://res.cloudinary.com/x/image/upload/a.jpg" : "", imagePublicId: i === 0 ? "shyfly/a" : "stale" }));
  tiles[3].label = "   ";
  const r = await save({ promoTiles: tiles });
  assert.equal(r.err, null);
  const got = saves[0].promoTiles;
  assert.equal(got.length, 5); // 8 sent → first 6 kept → the blank-headline one dropped
  assert.deepEqual(got.map((t) => t.label), ["T0", "T1", "T2", "T4", "T5"]);
  assert.equal(got[0].image, "https://res.cloudinary.com/x/image/upload/a.jpg");
  assert.equal(got[0].imagePublicId, "shyfly/a");
  assert.equal(got[0].sub, "Weekly offers");
  assert.equal(got[1].imagePublicId, ""); // no photo → a stale id is not kept
});

test("promo tiles: photo link must be http(s) or a site path; id only kept with a photo", async () => {
  reset();
  const bad = await save({ promoTiles: [tile(), tile({ image: "javascript:alert(1)" })] });
  assert.equal(bad.err.statusCode, 400);
  assert.match(bad.err.message, /Promo tile 2/);
  assert.equal(saves.length, 0); // nothing saved

  const ok = await save({ promoTiles: [tile({ image: "/banner.jpg", imagePublicId: "keep?" }), tile({ image: "", imagePublicId: "orphan" })] });
  assert.equal(ok.err, null);
  assert.equal(saves[0].promoTiles[0].image, "/banner.jpg");
  assert.equal(saves[0].promoTiles[1].imagePublicId, ""); // no photo → no id
  assert.equal(saves[0].promoTiles[1].sub, "Weekly offers");
});

test("banner slides: full layout needs a photo; a photo-only poster survives; wordless circle slide is dropped", async () => {
  reset();
  const r = await save({
    heroSlides: [
      slide({ image: "https://res.cloudinary.com/x/image/upload/h.jpg", imagePublicId: "shyfly/h", layout: "full" }),
      slide({ layout: "full" }), // asked for full but has no photo → falls back to the round frame
      slide({ title1: "", title2: "", image: "https://res.cloudinary.com/x/image/upload/p.jpg", imagePublicId: "shyfly/p", layout: "full" }), // poster: photo only
      slide({ title1: "", title2: "", image: "https://res.cloudinary.com/x/image/upload/c.jpg", layout: "circle" }), // no words, not a poster → dropped
      slide({ layout: "weird" }),
    ],
  });
  assert.equal(r.err, null);
  const h = saves[0].heroSlides;
  assert.deepEqual(h.map((x) => x.layout), ["full", "circle", "full", "circle"]);
  assert.equal(h[0].imagePublicId, "shyfly/h");
  assert.equal(h[1].image, "");
  assert.equal(h[2].title1, "");
});

test("banner slides: a photo that is not a link is rejected and nothing is saved", async () => {
  reset();
  const r = await save({ heroSlides: [slide({ image: "hero.jpg" })] });
  assert.equal(r.err.statusCode, 400);
  assert.match(r.err.message, /Banner slide 1/);
  assert.equal(saves.length, 0);
});

test("replaced / removed uploads are freed on Cloudinary — after the save, and only the ones no longer used", async () => {
  reset({
    heroSlides: [{ title1: "A", image: "https://x/a.jpg", imagePublicId: "shyfly/a" }, { title1: "B", image: "https://x/b.jpg", imagePublicId: "shyfly/b" }],
    promoTiles: [{ label: "T", image: "https://x/t.jpg", imagePublicId: "shyfly/t" }],
  });
  // keep slide A, swap slide B's photo for a new upload, drop the tile's photo
  const r = await save({
    heroSlides: [slide({ title1: "A", image: "https://x/a.jpg", imagePublicId: "shyfly/a" }), slide({ title1: "B", image: "https://x/b2.jpg", imagePublicId: "shyfly/b2" })],
    promoTiles: [tile({ image: "" })],
  });
  assert.equal(r.err, null);
  assert.deepEqual(destroyed.sort(), ["shyfly/b", "shyfly/t"]);
});

test("saving only the tiles never frees the banner photos", async () => {
  reset({ heroSlides: [{ title1: "A", image: "https://x/a.jpg", imagePublicId: "shyfly/a" }], promoTiles: [{ label: "T", image: "https://x/t.jpg", imagePublicId: "shyfly/t" }] });
  await save({ promoTiles: [tile({ image: "https://x/t.jpg", imagePublicId: "shyfly/t" })] });
  assert.deepEqual(destroyed, []);
  await save({ footerTagline: "hi" }); // content untouched → nothing to free either
  assert.deepEqual(destroyed, []);
});

test("if the save fails, no Cloudinary file is deleted", async () => {
  reset({ heroSlides: [{ title1: "A", image: "https://x/a.jpg", imagePublicId: "shyfly/a" }] });
  failSave = true;
  const r = await save({ heroSlides: [slide({ title1: "Z" })] });
  assert.ok(r.err);
  assert.deepEqual(destroyed, []);
});

test("the public store config never exposes Cloudinary ids, but keeps photo + layout", async () => {
  reset({
    heroSlides: [{ title1: "A", image: "https://x/a.jpg", imagePublicId: "shyfly/a", layout: "full", cta: "Go", to: "/shop", kind: "ornaments" }],
    promoTiles: [{ label: "T", tag: "Hot", sub: "Weekly offers", to: "/shop", kind: "ornaments", image: "https://x/t.jpg", imagePublicId: "shyfly/t" }],
  });
  const r = await run((req, res, next) => { res.set = () => res; return misc.storeConfig(req, res, next); });
  assert.equal(r.err, null);
  const { heroSlides, promoTiles } = r.body.config.content;
  assert.equal(heroSlides[0].image, "https://x/a.jpg");
  assert.equal(heroSlides[0].layout, "full");
  assert.equal(promoTiles[0].image, "https://x/t.jpg");
  assert.equal("imagePublicId" in heroSlides[0], false);
  assert.equal("imagePublicId" in promoTiles[0], false);
});
