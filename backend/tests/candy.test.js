const test = require("node:test");
const assert = require("node:assert/strict");
const { stub, q } = require("./helpers");

// fake wallet: one user, ledger rows collected in `ledger`
let bal = 100;
const ledger = [];
stub("models/User", {
  findById: () => q({ candies: bal }),
  findByIdAndUpdate: (_id, upd) => { bal += upd.$inc.candies; return q({ candies: bal }); },
  findOneAndUpdate: (f, upd) => { if (bal < f.candies.$gte) return q(null); bal += upd.$inc.candies; return q({ candies: bal }); },
});
stub("models/CandyTransaction", { create: async (r) => ledger.push(r) });
const candy = require("../utils/candy");

test("adjust: + adds, writes an 'admin' ledger row", async () => {
  const r = await candy.adjust("u1", 50, "Store: gift");
  assert.deepEqual(r, { balance: 150, applied: 50 });
  assert.equal(ledger.at(-1).type, "admin");
  assert.equal(ledger.at(-1).amount, 50);
  assert.equal(ledger.at(-1).balanceAfter, 150);
});
test("adjust: − takes at most the balance, never below 0", async () => {
  const r = await candy.adjust("u1", -500, "clawback");
  assert.deepEqual(r, { balance: 0, applied: -150 });
  assert.equal(ledger.at(-1).amount, -150);
  const again = await candy.adjust("u1", -10);
  assert.deepEqual(again, { balance: 0, applied: 0 }); // nothing to take, no ledger row
  assert.equal(ledger.length, 2);
});
test("adjust: 0 / junk does nothing", async () => {
  assert.equal(await candy.adjust("u1", 0), null);
  assert.equal(await candy.adjust("u1", "abc"), null);
});
