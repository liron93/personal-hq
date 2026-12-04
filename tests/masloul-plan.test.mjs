import assert from "node:assert/strict";
import test from "node:test";
import {
  HORIZON, FOCUS_YEAR, normalizeGoal, upsertGoal, removeGoal, togglePrerequisite, progressOf, dataGaps, riskReasons, atRiskGoals,
  weekKey, setWeekPriorities, togglePriority, setDayFocus, toggleDayDone, nextAction, addDecision, decide, openDecisions,
  addReview, dueReviews, investableCash, sampleGoals, hasSample, removeSample, ensurePlan, periodOf,
} from "../companies/masloul/plan.mjs";
import { summarize } from "../companies/masloul/model.js";

let n = 0;
const id = () => `id${++n}`;
const TODAY = "2027-03-10"; // יום רביעי

test("האופק הוא 2027–2031; 2026 אינה שנת יעד", () => {
  assert.deepEqual(HORIZON, [2027, 2028, 2029, 2030, 2031]);
  assert.equal(FOCUS_YEAR, 2027);
  assert.equal(normalizeGoal({ outcome: "x", level: "year", year: 2026 }, "a").year, 2027);
  assert.equal(normalizeGoal({ outcome: "x", level: "year", year: 2030 }, "a").year, 2030);
  assert.equal(normalizeGoal({ outcome: "x", level: "month", month: "2026-05" }, "a").month, "2027-01");
  assert.equal(periodOf(normalizeGoal({ outcome: "x", level: "vision" }, "a")), "2027–2031");
});

test("לא ממציאים נתונים: שדות חסרים נשארים null, התקדמות null עד שיש baseline+יעד+נוכחי", () => {
  const g = normalizeGoal({ outcome: "קרן חירום", level: "year" }, "a");
  for (const k of ["metric", "unit", "baseline", "target", "current", "dueDate", "owner", "risk", "notes"]) assert.equal(g[k], null, k);
  assert.equal(progressOf(g), null);
  assert.deepEqual(dataGaps(g), ["אין מדד", "אין ערך יעד", "אין מצב נוכחי", "אין תאריך יעד"]);
  assert.equal(progressOf({ ...g, baseline: 0, target: 6, current: 3 }), 50);
  assert.equal(progressOf({ ...g, baseline: "", target: 6, current: 3 }), null);
});

test("יעד בלי תוצאה לא נשמר; עדכון לפי id; מחיקה מנתקת צאצאים ולא מוחקת אותם", () => {
  let s = upsertGoal(null, { outcome: "  " }, "x");
  assert.equal(s.goals.length, 0);
  s = upsertGoal(s, { outcome: "חזון", level: "vision" }, "v");
  s = upsertGoal(s, { outcome: "שנתי", level: "year", parentId: "v" }, "y");
  s = upsertGoal(s, { id: "y", outcome: "שנתי מעודכן", level: "year", parentId: "v" });
  assert.equal(s.goals.length, 2);
  assert.equal(s.goals.find(g => g.id === "y").outcome, "שנתי מעודכן");
  s = removeGoal(s, "v");
  assert.deepEqual(s.goals.map(g => [g.id, g.parentId]), [["y", null]]);
});

test("סיכון: סטטוס, תאריך שעבר, תנאי מקדים פתוח וסיכון מפורש; יעד שהושג לא בסיכון", () => {
  const g = normalizeGoal({ outcome: "x", status: "at_risk", dueDate: "2027-01-01", prerequisites: ["לחבר נתונים", "לפתוח חשבון"], risk: "תלוי בהלוואה" }, "g");
  assert.deepEqual(riskReasons(g, TODAY), ["סומן בסיכון", "תאריך היעד עבר", "תנאי מקדים פתוח: לחבר נתונים (+1)", "תלוי בהלוואה"]);
  assert.deepEqual(riskReasons({ ...g, status: "done" }, TODAY), []);
  let s = upsertGoal(null, { ...g }, "g");
  s = togglePrerequisite(s, "g", s.goals[0].prerequisites[0].id);
  assert.ok(riskReasons(s.goals[0], TODAY).includes("תנאי מקדים פתוח: לפתוח חשבון"));
  assert.equal(atRiskGoals(upsertGoal(null, { outcome: "שקט" }, "q"), TODAY).length, 0);
});

test("שבוע מתחיל ביום ראשון; עד 3 עדיפויות; סימון נשמר כשהטקסט לא השתנה", () => {
  assert.equal(weekKey(TODAY), "2027-03-07");
  assert.equal(weekKey("2027-03-07"), "2027-03-07");
  const wk = weekKey(TODAY);
  let s = setWeekPriorities(null, wk, ["א", "", "ב", "ג", "ד"], id);
  assert.deepEqual(s.weeks[wk].priorities.map(p => p.text), ["א", "ב", "ג"]);
  s = togglePriority(s, wk, s.weeks[wk].priorities[0].id);
  s = setWeekPriorities(s, wk, ["א", "ב חדש", "ג"], id);
  assert.deepEqual(s.weeks[wk].priorities.map(p => p.done), [true, false, false]);
});

test("הפעולה הבאה: פוקוס יומי → עדיפות שבועית → תנאי מקדים של יעד בסיכון → החלטה → הגדרה", () => {
  let s = ensurePlan(null);
  assert.equal(nextAction(s, TODAY).text, "להגדיר יעד אחד ל-2027");
  s = upsertGoal(s, { outcome: "יעד", level: "year", year: 2027, status: "at_risk", prerequisites: ["לפתוח קרן"] }, "g");
  s = addDecision(s, { question: "לקנות או לשכור?" }, "d1");
  assert.deepEqual([nextAction(s, TODAY).kind, nextAction(s, TODAY).text], ["prerequisite", "לפתוח קרן"]);
  s = togglePrerequisite(s, "g", s.goals[0].prerequisites[0].id);
  assert.equal(nextAction(s, TODAY).kind, "decision");
  s = decide(s, "d1", "לקנות", "now");
  assert.equal(openDecisions(s).length, 0);
  assert.equal(nextAction(s, TODAY).text, "לבחור 3 עדיפויות לשבוע");
  s = setWeekPriorities(s, weekKey(TODAY), ["לדבר עם הבנק"], id);
  assert.equal(nextAction(s, TODAY).text, "לדבר עם הבנק");
  s = setDayFocus(s, TODAY, "לשלוח מייל");
  assert.equal(nextAction(s, TODAY).text, "לשלוח מייל");
  s = toggleDayDone(s, TODAY);
  assert.equal(nextAction(s, TODAY).text, "לדבר עם הבנק");
  assert.equal(setDayFocus(s, TODAY, "  ").days[TODAY], undefined);
});

test("סקירות: אחת לכל תקופה, ומה שעוד לא נעשה מסומן", () => {
  let s = ensurePlan(null);
  assert.deepEqual(dueReviews(s, TODAY), ["week", "month", "quarter"]);
  assert.equal(addReview(s, { kind: "week" }, TODAY, "now", "r0").reviews.length, 0, "סקירה ריקה לא נשמרת");
  s = addReview(s, { kind: "week", wins: "x" }, TODAY, "now", "r1");
  s = addReview(s, { kind: "week", wins: "y" }, TODAY, "now", "r2");
  assert.equal(s.reviews.length, 1);
  assert.deepEqual(dueReviews(s, TODAY), ["month", "quarter"]);
  assert.equal(s.reviews[0].period, "2027-03-07");
});

test("כסף פנוי להשקעה: רק ממספר שכלכלה מחזירה, אחרת ממתין לנתונים", () => {
  assert.deepEqual(investableCash(null), { status: "waiting", value: null });
  assert.deepEqual(investableCash({ netWorth: 100000 }), { status: "waiting", value: null });
  assert.deepEqual(investableCash({ investableCash: 5000 }), { status: "ready", value: 5000 });
});

test("נתוני דוגמה מסומנים, בלי מספרים, ונמחקים בלי לגעת ביעדים אמיתיים", () => {
  let s = upsertGoal(null, { outcome: "אמיתי" }, "real");
  s = { ...s, goals: [...s.goals, ...sampleGoals(id)] };
  assert.ok(hasSample(s));
  for (const g of s.goals.filter(x => x.sample)) { assert.ok(g.outcome.startsWith("דוגמה")); assert.equal(g.target, null); assert.equal(g.current, null); }
  s = removeSample(s);
  assert.deepEqual(s.goals.map(g => g.id), ["real"]);
});

test("summarize למנכ\"ל: עדיפויות פתוחות, דגל סיכון והפעולה הבאה", () => {
  assert.deepEqual(summarize(null, TODAY), { openTasks: 0, nextPayment: null, daysToPay: null, latestUpdate: null, flag: "green", atRiskCount: 0, nextAction: null });
  let s = upsertGoal(null, { outcome: "יעד", status: "off_track" }, "g");
  s = setWeekPriorities(s, weekKey(TODAY), ["א", "ב"], id);
  const sum = summarize(s, TODAY);
  assert.equal(sum.openTasks, 2);
  assert.equal(sum.flag, "amber");
  assert.equal(sum.nextAction, "א");
});
