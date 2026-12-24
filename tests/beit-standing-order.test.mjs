import test from "node:test";
import assert from "node:assert/strict";
import { paymentStatus, standingOrder, STANDING_ORDER } from "../companies/beit-hadash/model.js";

const order = (extra = {}) => ({ id: "s", type: STANDING_ORDER, amount: 2500, monthlyUntil: "2027-03-01", ...extra });
const item = payments => ({ estimate: 30000, lines: [], payments });

test("בלי תשלום ראשון הפריסה נגזרת מהיתרה ומתאריך הסיום, ומתקדמת כל חודש", () => {
  const i = item([order()]);
  const s = paymentStatus(i, "2026-12-24").orders.s;
  assert.deepEqual([s.count, s.paidCount, s.paid, s.start, s.next, s.estimated], [12, 9, 22500, "2026-04-01", "2027-01-01", true]);
  assert.equal(paymentStatus(i, "2026-12-31").paid, 22500);
  assert.equal(paymentStatus(i, "2027-01-01").paid, 25000);
  assert.equal(paymentStatus(i, "2028-01-01").paid, 30000);
});

test("מקדמה מקטינה את מספר התשלומים", () => {
  const r = paymentStatus(item([{ id: "a", type: "מקדמה", amount: 5000 }, order()]), "2026-12-24");
  assert.equal(r.orders.s.count, 10);
  assert.equal(r.paid, 5000 + 17500);
});

test("תשלום ראשון ידוע, עם סיום ובלי סיום, וסוף חודש", () => {
  assert.deepEqual((({ count, paidCount }) => [count, paidCount])(standingOrder(order({ monthlyFrom: "2026-11-01" }), 30000, "2026-12-24")), [5, 2]);
  assert.equal(standingOrder(order({ monthlyFrom: "2026-11-01", monthlyUntil: "" }), 0, "2026-12-24").paid, 5000);
  assert.equal(standingOrder(order({ monthlyFrom: "2027-01-31", monthlyUntil: "2027-04-30" }), 0, "2027-02-28").paidCount, 2);
  assert.equal(standingOrder(order({ monthlyFrom: "2027-05-01", monthlyUntil: "" }), 0, "2026-12-24").paid, 0);
});

test("חסרים נתונים: לא נספר כשולם", () => {
  assert.equal(standingOrder(order({ monthlyUntil: "" }), 30000, "2026-12-24").missing, "dates");
  assert.equal(paymentStatus(item([order({ monthlyUntil: "" })]), "2026-12-24").paid, 0);
});
