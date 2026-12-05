import assert from "node:assert/strict";
import test from "node:test";
import { ensureEvening, isConfigured, setScenarioOptions, choosePlan, clearPlan, closeNight, nightFor, pendingClose, SCENARIOS } from "../companies/health/evening.mjs";

let n = 0;
const makeId = () => `o${++n}`;
const NOW = "2026-12-04T19:00:00.000Z";
const setup = () => setScenarioOptions(setScenarioOptions(null, "home", ["ארוחה רגילה", "מרק וכריך"], makeId), "tired", ["משהו פשוט"], makeId);

test("מצב ריק: נתונים ישנים בלי השדה מנורמלים, ועוד לא מוגדר", () => {
  const ev = ensureEvening(undefined);
  assert.deepEqual(Object.keys(ev.options).sort(), SCENARIOS.map(s => s.id).sort());
  assert.deepEqual(ev.nights, []);
  assert.equal(isConfigured(ev), false);
});

test("הגדרת אפשרויות: עד 2, טקסט ריק נזרק, מזהים נשמרים בעריכה", () => {
  const ev = setScenarioOptions(null, "home", ["  א  ", "", "ב", "ג"], makeId);
  assert.deepEqual(ev.options.home.map(o => o.text), ["א", "ב"]);
  assert.equal(isConfigured(ev), true);
  const edited = setScenarioOptions(ev, "home", ["א מעודכן", "ב"], makeId);
  assert.deepEqual(edited.options.home.map(o => o.id), ev.options.home.map(o => o.id));
  assert.deepEqual(setScenarioOptions(ev, "לא-קיים", ["x"], makeId), ensureEvening(ev), "תרחיש לא מוכר לא משנה כלום");
});

test("בחירה להערב שומרת את הטקסט ואת הפינוק; אפשרות שלא הוגדרה לא נשמרת", () => {
  const ev = setup();
  const opt = ev.options.home[1];
  const chosen = choosePlan(ev, { date: "2026-12-04", scenario: "home", optionId: opt.id, treat: " קוביית שוקולד ", now: NOW });
  const night = nightFor(chosen, "2026-12-04");
  assert.equal(night.plan, "מרק וכריך");
  assert.equal(night.treat, "קוביית שוקולד");
  assert.equal(night.outcome, null);
  assert.deepEqual(choosePlan(ev, { date: "2026-12-04", scenario: "out", optionId: opt.id, now: NOW }).nights, []);
});

test("שינוי האפשרויות אחרי בחירה לא משכתב את מה שנבחר", () => {
  const ev = setup();
  const chosen = choosePlan(ev, { date: "2026-12-04", scenario: "home", optionId: ev.options.home[0].id, now: NOW });
  const edited = setScenarioOptions(chosen, "home", ["משהו אחר"], makeId);
  assert.equal(nightFor(edited, "2026-12-04").plan, "ארוחה רגילה");
});

test("סגירה: תוצאה מוכרת וסיבה אופציונלית; ערב סגור לא נדרס ולא נמחק", () => {
  const ev = setup();
  let s = choosePlan(ev, { date: "2026-12-04", scenario: "tired", optionId: ev.options.tired[0].id, now: NOW });
  assert.deepEqual(closeNight(s, { date: "2026-12-04", outcome: "bogus", now: NOW }), ensureEvening(s), "תוצאה לא מוכרת לא נשמרת");
  s = closeNight(s, { date: "2026-12-04", outcome: "changed", reason: "הגיעו חברים", now: NOW });
  assert.equal(nightFor(s, "2026-12-04").outcome, "changed");
  assert.equal(nightFor(s, "2026-12-04").reason, "הגיעו חברים");
  assert.equal(nightFor(choosePlan(s, { date: "2026-12-04", scenario: "home", optionId: ev.options.home[0].id, now: NOW }), "2026-12-04").plan, "משהו פשוט");
  assert.equal(clearPlan(s, "2026-12-04").nights.length, 1);
});

test("לבחור מחדש לפני סגירה מוחק את הבחירה של היום בלבד", () => {
  const ev = setup();
  const s = choosePlan(ev, { date: "2026-12-04", scenario: "home", optionId: ev.options.home[0].id, now: NOW });
  assert.equal(nightFor(clearPlan(s, "2026-12-04"), "2026-12-04"), null);
});

test("סגירה של ערב קודם מוצעת עד יומיים אחורה, לא של היום ולא של ערב סגור", () => {
  const ev = setup();
  const id = ev.options.home[0].id;
  let s = choosePlan(ev, { date: "2026-12-01", scenario: "home", optionId: id, now: NOW });
  s = choosePlan(s, { date: "2026-12-03", scenario: "home", optionId: id, now: NOW });
  s = choosePlan(s, { date: "2026-12-04", scenario: "home", optionId: id, now: NOW });
  assert.equal(pendingClose(s, "2026-12-04").date, "2026-12-03");
  s = closeNight(s, { date: "2026-12-03", outcome: "as_planned", now: NOW });
  assert.equal(pendingClose(s, "2026-12-04"), null, "ה-1 בדצמבר ישן מדי, ה-4 הוא היום");
});
