// מסלול 2027–2031 (עמית, P0 ב-Issue #7): תכנון חמש שנים שמתפרק ל-2027 → רבעון → חודש → 3 עדיפויות
// שבועיות → פוקוס יומי, ומקשר בית, כסף, קריירה ובריאות. לא רשימת משימות: המטרה היא להראות מה
// מסכן את המסלול ומה הפעולה הבאה. כלל קבוע: לא ממציאים נתונים - שדה חסר נשאר null ומוצג כ"ממתין
// לנתונים", ונתוני דוגמה מסומנים sample:true. 2026 היא רק נקודת פתיחה (baseline), לא שנת יעד.
// קובץ טהור (בלי React/Supabase), נבדק ב-node:test.

export const HORIZON = Object.freeze([2027, 2028, 2029, 2030, 2031]);
export const FOCUS_YEAR = 2027;
export const BASELINE_YEAR = 2026;

export const DOMAINS = Object.freeze([
  { id: "home", label: "בית" },
  { id: "money", label: "כסף" },
  { id: "career", label: "קריירה" },
  { id: "health", label: "בריאות" },
]);
export const LEVELS = Object.freeze([
  { id: "vision", label: "חזון 2031" },
  { id: "year", label: "יעד שנתי" },
  { id: "quarter", label: "רבעון" },
  { id: "month", label: "חודש" },
]);
export const STATUSES = Object.freeze([
  { id: "not_started", label: "טרם התחיל" },
  { id: "on_track", label: "במסלול" },
  { id: "at_risk", label: "בסיכון" },
  { id: "off_track", label: "סטה מהמסלול" },
  { id: "done", label: "הושג" },
]);
export const REVIEW_KINDS = Object.freeze([
  { id: "week", label: "סקירה שבועית" },
  { id: "month", label: "סקירה חודשית" },
  { id: "quarter", label: "סקירה רבעונית" },
]);
export const MAX_WEEKLY = 3;
export const WAITING = "ממתין לנתונים";

const DOMAIN_IDS = new Set(DOMAINS.map(d => d.id));
const LEVEL_IDS = new Set(LEVELS.map(l => l.id));
const STATUS_IDS = new Set(STATUSES.map(s => s.id));
const REVIEW_IDS = new Set(REVIEW_KINDS.map(r => r.id));
const text = (v, max = 280) => String(v ?? "").trim().slice(0, max);
const num = v => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const isoDate = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const labelOf = (list, id) => list.find(x => x.id === id)?.label || "";
export const domainLabel = id => labelOf(DOMAINS, id);
export const levelLabel = id => labelOf(LEVELS, id);
export const statusLabel = id => labelOf(STATUSES, id);
export const reviewLabel = id => labelOf(REVIEW_KINDS, id);

export const EMPTY = Object.freeze({ goals: [], weeks: {}, days: {}, decisions: [], reviews: [] });

export function ensurePlan(d) {
  const b = d && typeof d === "object" ? d : {};
  return {
    goals: Array.isArray(b.goals) ? b.goals : [],
    weeks: b.weeks && typeof b.weeks === "object" ? b.weeks : {},
    days: b.days && typeof b.days === "object" ? b.days : {},
    decisions: Array.isArray(b.decisions) ? b.decisions : [],
    reviews: Array.isArray(b.reviews) ? b.reviews : [],
  };
}

// ---------- זמן ----------
export const yearOf = iso => Number(String(iso).slice(0, 4));
export const monthOf = iso => String(iso).slice(0, 7);
export const quarterOf = iso => Math.floor((Number(String(iso).slice(5, 7)) - 1) / 3) + 1;
/** שבוע ישראלי: מתחיל ביום ראשון. המפתח הוא תאריך יום ראשון (YYYY-MM-DD). */
export function weekKey(iso) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}
/** תקופה של יעד, להצגה ולסינון: vision → "2027–2031", year → "2027", quarter → "2027-Q2", month → "2027-05". */
export function periodOf(goal) {
  if (goal.level === "vision") return `${HORIZON[0]}–${HORIZON[HORIZON.length - 1]}`;
  if (goal.level === "year") return String(goal.year ?? "");
  if (goal.level === "quarter") return goal.year && goal.quarter ? `${goal.year}-Q${goal.quarter}` : "";
  return goal.month || "";
}

// ---------- יעדים ----------
/** יוצר/מנרמל יעד. שדות שלא הוזנו נשארים null - לא ממלאים ברירת מחדל מספרית. */
export function normalizeGoal(fields, id) {
  const f = fields || {};
  const level = LEVEL_IDS.has(f.level) ? f.level : "year";
  const year = num(f.year);
  const quarter = num(f.quarter);
  return {
    id: f.id || id,
    level,
    parentId: f.parentId || null,
    domain: DOMAIN_IDS.has(f.domain) ? f.domain : "home",
    outcome: text(f.outcome, 160),
    metric: text(f.metric, 80) || null,
    unit: text(f.unit, 20) || null,
    baseline: num(f.baseline),
    target: num(f.target),
    current: num(f.current),
    // שנת יעד חייבת להיות בתוך האופק; 2026 לא שנת יעד (רק baseline).
    year: level === "vision" ? null : HORIZON.includes(year) ? year : FOCUS_YEAR,
    quarter: level === "quarter" && quarter >= 1 && quarter <= 4 ? quarter : level === "quarter" ? 1 : null,
    month: level === "month" && /^\d{4}-\d{2}$/.test(String(f.month || "")) && HORIZON.includes(yearOf(f.month)) ? f.month : level === "month" ? `${FOCUS_YEAR}-01` : null,
    dueDate: isoDate(f.dueDate),
    status: STATUS_IDS.has(f.status) ? f.status : "not_started",
    owner: text(f.owner, 40) || null,
    prerequisites: (Array.isArray(f.prerequisites) ? f.prerequisites : [])
      .map((p, i) => (typeof p === "string" ? { id: `${f.id || id}-p${i}`, text: text(p, 120), done: false } : { id: p.id || `${f.id || id}-p${i}`, text: text(p.text, 120), done: !!p.done }))
      .filter(p => p.text),
    risk: text(f.risk, 200) || null,
    notes: text(f.notes, 600) || null,
    sample: !!f.sample,
  };
}

export function upsertGoal(state, fields, id) {
  const s = ensurePlan(state);
  const goal = normalizeGoal(fields, id);
  if (!goal.outcome) return s;
  const exists = s.goals.some(g => g.id === goal.id);
  return { ...s, goals: exists ? s.goals.map(g => (g.id === goal.id ? goal : g)) : [...s.goals, goal] };
}

/** מחיקה: גם צאצאים מתנתקים (parentId → null), לא נמחקים בשרשרת בשקט. */
export function removeGoal(state, id) {
  const s = ensurePlan(state);
  return { ...s, goals: s.goals.filter(g => g.id !== id).map(g => (g.parentId === id ? { ...g, parentId: null } : g)) };
}

export function togglePrerequisite(state, goalId, preId) {
  const s = ensurePlan(state);
  return { ...s, goals: s.goals.map(g => (g.id !== goalId ? g : { ...g, prerequisites: g.prerequisites.map(p => (p.id === preId ? { ...p, done: !p.done } : p)) })) };
}

export const childrenOf = (state, id) => ensurePlan(state).goals.filter(g => g.parentId === id);
export const goalsAt = (state, level, period) => ensurePlan(state).goals.filter(g => g.level === level && (period == null || periodOf(g) === String(period)));

/** התקדמות באחוזים רק כשיש baseline, יעד ומצב נוכחי אמיתיים. אחרת null (= "ממתין לנתונים"). */
export function progressOf(goal) {
  const { baseline, target, current } = goal || {};
  if (![baseline, target, current].every(v => typeof v === "number" && Number.isFinite(v)) || target === baseline) return null;
  return Math.max(0, Math.min(100, Math.round(((current - baseline) / (target - baseline)) * 100)));
}

/** חוסרי נתונים (לא סיכון, אבל מונעים לדעת אם במסלול). */
export function dataGaps(goal) {
  const gaps = [];
  if (!goal.metric) gaps.push("אין מדד");
  if (goal.target == null) gaps.push("אין ערך יעד");
  if (goal.current == null) gaps.push("אין מצב נוכחי");
  if (!goal.dueDate && goal.level !== "vision") gaps.push("אין תאריך יעד");
  return gaps;
}

/** למה היעד מסכן את המסלול. רשימה ריקה = אין סיכון ידוע. יעד שהושג לא בסיכון. */
export function riskReasons(goal, today) {
  if (goal.status === "done") return [];
  const out = [];
  if (goal.status === "off_track") out.push("סטה מהמסלול");
  else if (goal.status === "at_risk") out.push("סומן בסיכון");
  if (goal.dueDate && goal.dueDate < today) out.push("תאריך היעד עבר");
  const open = goal.prerequisites.filter(p => !p.done);
  if (open.length) out.push(`תנאי מקדים פתוח: ${open[0].text}${open.length > 1 ? ` (+${open.length - 1})` : ""}`);
  if (goal.risk) out.push(goal.risk);
  return out;
}

export function atRiskGoals(state, today) {
  return ensurePlan(state).goals.map(g => ({ goal: g, reasons: riskReasons(g, today) })).filter(x => x.reasons.length)
    .sort((a, b) => b.reasons.length - a.reasons.length);
}

// ---------- שבוע / יום ----------
export function weekPriorities(state, wk) {
  return ensurePlan(state).weeks[wk]?.priorities || [];
}
export function setWeekPriorities(state, wk, items, makeId) {
  const s = ensurePlan(state);
  const prev = weekPriorities(s, wk);
  const priorities = (Array.isArray(items) ? items : []).map(it => (typeof it === "string" ? { text: it } : it))
    .map(it => ({ ...it, text: text(it.text, 140) })).filter(it => it.text).slice(0, MAX_WEEKLY)
    .map((it, i) => ({ id: prev[i]?.id || makeId(), text: it.text, goalId: it.goalId || null, done: prev[i]?.text === it.text ? !!prev[i].done : false }));
  return { ...s, weeks: { ...s.weeks, [wk]: { priorities } } };
}
export function togglePriority(state, wk, id) {
  const s = ensurePlan(state);
  return { ...s, weeks: { ...s.weeks, [wk]: { priorities: weekPriorities(s, wk).map(p => (p.id === id ? { ...p, done: !p.done } : p)) } } };
}
export function setDayFocus(state, date, focus, goalId = null) {
  const s = ensurePlan(state);
  const f = text(focus, 140);
  const days = { ...s.days };
  if (f) days[date] = { focus: f, goalId: goalId || null, done: s.days[date]?.focus === f ? !!s.days[date].done : false };
  else delete days[date];
  return { ...s, days };
}
export function toggleDayDone(state, date) {
  const s = ensurePlan(state);
  return s.days[date] ? { ...s, days: { ...s.days, [date]: { ...s.days[date], done: !s.days[date].done } } } : s;
}

// ---------- החלטות ----------
export function addDecision(state, { question, options, due, goalId }, id) {
  const s = ensurePlan(state);
  const q = text(question, 200);
  if (!q) return s;
  return { ...s, decisions: [...s.decisions, { id, question: q, options: text(options, 300) || null, due: isoDate(due), goalId: goalId || null, decision: null, decidedAt: null }] };
}
export function decide(state, id, decision, now) {
  const s = ensurePlan(state);
  const v = text(decision, 300);
  return { ...s, decisions: s.decisions.map(d => (d.id === id ? { ...d, decision: v || null, decidedAt: v ? now : null } : d)) };
}
export const openDecisions = state => ensurePlan(state).decisions.filter(d => !d.decision).sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));

// ---------- סקירות ----------
export function reviewPeriod(kind, today) {
  if (kind === "week") return weekKey(today);
  if (kind === "month") return monthOf(today);
  return `${yearOf(today)}-Q${quarterOf(today)}`;
}
export function addReview(state, { kind, wins, misses, next }, today, now, id) {
  const s = ensurePlan(state);
  if (!REVIEW_IDS.has(kind)) return s;
  const r = { id, kind, period: reviewPeriod(kind, today), wins: text(wins, 600), misses: text(misses, 600), next: text(next, 600), createdAt: now };
  if (!r.wins && !r.misses && !r.next) return s;
  return { ...s, reviews: [...s.reviews.filter(x => !(x.kind === kind && x.period === r.period)), r] };
}
/** אילו סקירות עוד לא נעשו לתקופה הנוכחית. */
export const dueReviews = (state, today) => REVIEW_KINDS.map(r => r.id).filter(k => !ensurePlan(state).reviews.some(x => x.kind === k && x.period === reviewPeriod(k, today)));

// ---------- השקעות ----------
/** כלל השקעות: כסף פנוי להשקעה מגיע רק מכלכלה (שבתאי), דרך summarize שלה. כל עוד אין שם שדה
    investableCash מספרי - "ממתין לנתונים". לעולם לא מחושב או משוער כאן. */
export function investableCash(kesefSummary) {
  const v = kesefSummary?.investableCash;
  return typeof v === "number" && Number.isFinite(v) ? { status: "ready", value: v } : { status: "waiting", value: null };
}

// ---------- הפעולה הבאה ----------
/** פעולה אחת ברורה, לפי סדר: פוקוס היום שלא בוצע → עדיפות שבועית פתוחה → תנאי מקדים פתוח של יעד בסיכון →
    החלטה פתוחה → הגדרת עדיפויות לשבוע → הגדרת יעד ל-2027. */
export function nextAction(state, today) {
  const s = ensurePlan(state);
  const day = s.days[today];
  if (day?.focus && !day.done) return { kind: "day", text: day.focus, why: "הפוקוס שבחרת להיום" };
  const open = weekPriorities(s, weekKey(today)).find(p => !p.done);
  if (open) return { kind: "week", text: open.text, why: "עדיפות פתוחה השבוע" };
  for (const { goal } of atRiskGoals(s, today)) {
    const pre = goal.prerequisites.find(p => !p.done);
    if (pre) return { kind: "prerequisite", text: pre.text, why: `תנאי מקדים ל"${goal.outcome}"`, goalId: goal.id };
  }
  const dec = openDecisions(s)[0];
  if (dec) return { kind: "decision", text: dec.question, why: "החלטה שממתינה לך" };
  if (!s.goals.some(g => g.level === "year" && g.year === FOCUS_YEAR)) return { kind: "setup", text: `להגדיר יעד אחד ל-${FOCUS_YEAR}`, why: "אין עדיין יעד לשנה הראשונה" };
  return { kind: "setup", text: "לבחור 3 עדיפויות לשבוע", why: "השבוע עוד לא תוכנן" };
}

// ---------- נתוני דוגמה ----------
/** דוגמה מסומנת בבירור (sample:true). בלי מספרים אישיים - יחידות ויעדים כלליים להמחשה בלבד. */
export function sampleGoals(makeId) {
  const v = makeId(), y = makeId(), q = makeId();
  return [
    { id: v, level: "vision", domain: "money", outcome: "דוגמה: בית בבעלות וחיסכון יציב עד 2031", sample: true },
    { id: y, level: "year", parentId: v, year: 2027, domain: "money", outcome: "דוגמה: קרן חירום מלאה", metric: "חודשי הוצאה בחיסכון", unit: "חודשים", sample: true, prerequisites: ["דוגמה: לחבר נתוני הוצאות משבתאי"] },
    { id: q, level: "quarter", parentId: y, year: 2027, quarter: 1, domain: "career", outcome: "דוגמה: תפקיד מוצר חדש", metric: "הצעות עבודה", unit: "הצעות", sample: true },
    { id: makeId(), level: "year", year: 2027, domain: "health", outcome: "דוגמה: 3 אימונים בשבוע כשגרה", metric: "אימונים בשבוע", unit: "אימונים", sample: true },
  ].map(g => normalizeGoal(g, g.id));
}
export const hasSample = state => ensurePlan(state).goals.some(g => g.sample);
export const removeSample = state => { const s = ensurePlan(state); return { ...s, goals: s.goals.filter(g => !g.sample) }; };
