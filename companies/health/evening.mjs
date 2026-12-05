// תוכנית ערב (עמית, P0 בחברת גל): בוחרים תרחיש להערב, ואז אחת משתי אפשרויות שהמשתמש הגדיר
// מראש - לא המלצה של המערכת. פינוק מתוכנן אופציונלי. בלי קלוריות, בלי שיפוט ובלי שינוי
// אוטומטי של שום דבר אחר. בסוף: סגירה קצרה (בערך לפי התוכנית / שיניתי / לא השתמשתי).
// קובץ טהור (בלי React), נבדק ב-node:test.

export const SCENARIOS = Object.freeze([
  { id: "home", label: "בבית" },
  { id: "out", label: "בחוץ" },
  { id: "tired", label: "עייף" },
  { id: "event", label: "אירוע" },
]);
export const OUTCOMES = Object.freeze([
  { id: "as_planned", label: "בערך לפי התוכנית" },
  { id: "changed", label: "שיניתי" },
  { id: "unused", label: "לא השתמשתי" },
]);
export const MAX_OPTIONS = 2;
const MAX_TEXT = 120;
// ערב שלא נסגר מוצע לסגירה עד יומיים אחורה; אחר כך הוא פשוט נשאר פתוח, בלי תזכורת מציקה.
const CLOSE_WINDOW_DAYS = 2;

const SCENARIO_IDS = new Set(SCENARIOS.map(s => s.id));
const OUTCOME_IDS = new Set(OUTCOMES.map(o => o.id));
const clean = s => String(s ?? "").trim().slice(0, MAX_TEXT);
const daysBetween = (a, b) => Math.round((new Date(b + "T12:00") - new Date(a + "T12:00")) / 86400000);

export const EMPTY_EVENING = Object.freeze({ options: {}, nights: [] });

export function ensureEvening(ev) {
  const base = ev && typeof ev === "object" ? ev : {};
  const options = {};
  for (const id of SCENARIO_IDS) {
    const list = Array.isArray(base.options?.[id]) ? base.options[id] : [];
    options[id] = list.filter(o => o && clean(o.text)).slice(0, MAX_OPTIONS);
  }
  return { options, nights: Array.isArray(base.nights) ? base.nights : [] };
}

export const scenarioLabel = id => SCENARIOS.find(s => s.id === id)?.label || "";
export const outcomeLabel = id => OUTCOMES.find(o => o.id === id)?.label || "";
export const isConfigured = ev => SCENARIOS.some(s => ensureEvening(ev).options[s.id].length > 0);

/** מגדיר עד 2 אפשרויות לתרחיש. טקסט ריק נזרק. מזהים קיימים נשמרים לפי מיקום, כדי שערב שכבר נבחר לא יאבד הפניה. */
export function setScenarioOptions(ev, scenario, texts, makeId) {
  if (!SCENARIO_IDS.has(scenario)) return ensureEvening(ev);
  const cur = ensureEvening(ev);
  const prev = cur.options[scenario];
  const next = (Array.isArray(texts) ? texts : []).map(clean).filter(Boolean).slice(0, MAX_OPTIONS)
    .map((text, i) => ({ id: prev[i]?.id || makeId(), text }));
  return { ...cur, options: { ...cur.options, [scenario]: next } };
}

export const nightFor = (ev, date) => ensureEvening(ev).nights.find(n => n.date === date) || null;

/** "זו התוכנית שלי להערב". הטקסט של האפשרות נשמר בתוך הערב עצמו, כך ששינוי האפשרויות מאוחר יותר לא משכתב היסטוריה. */
export function choosePlan(ev, { date, scenario, optionId, treat, now }) {
  const cur = ensureEvening(ev);
  const option = cur.options[scenario]?.find(o => o.id === optionId);
  if (!date || !option) return cur;
  const existing = nightFor(cur, date);
  if (existing?.outcome) return cur; // ערב שנסגר לא נפתח מחדש בשקט
  const night = { date, scenario, optionId, plan: option.text, treat: clean(treat) || null, outcome: null, reason: "", chosenAt: now, closedAt: null };
  return { ...cur, nights: [...cur.nights.filter(n => n.date !== date), night] };
}

/** ביטול הבחירה להערב (לפני סגירה) - כדי לבחור מחדש. */
export function clearPlan(ev, date) {
  const cur = ensureEvening(ev);
  const n = nightFor(cur, date);
  if (!n || n.outcome) return cur;
  return { ...cur, nights: cur.nights.filter(x => x.date !== date) };
}

export function closeNight(ev, { date, outcome, reason, now }) {
  const cur = ensureEvening(ev);
  if (!OUTCOME_IDS.has(outcome)) return cur;
  return { ...cur, nights: cur.nights.map(n => (n.date === date ? { ...n, outcome, reason: clean(reason), closedAt: now } : n)) };
}

/** ערב קודם שנבחרה לו תוכנית ולא נסגר (עד יומיים אחורה) - להציע סגירה קצרה. הערב של היום נסגר במקום שלו. */
export function pendingClose(ev, today) {
  return ensureEvening(ev).nights
    .filter(n => !n.outcome && n.date < today && daysBetween(n.date, today) <= CLOSE_WINDOW_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}
