
export const STORE_KEY = "hq:health:v1";
export const uid = () => Math.random().toString(36).slice(2, 10);
export const todayISO = () => new Date().toISOString().slice(0, 10);
export const INIT = {
  profile: { complete: false, goal: "", experience: "", availability: "", equipment: "", limitations: "", sensitiveFlag: false },
  meals: [],
  workouts: [],
  plan: [],
  tasks: [],
  updates: [],
  evening: { options: {}, nights: [] }, // תוכנית ערב (evening.mjs); נתונים ישנים בלי השדה מנורמלים שם
};
const weekStart = () => { const d = new Date(); const day = d.getDay(); d.setDate(d.getDate() - day); d.setHours(0, 0, 0, 0); return d; };
const isThisWeek = value => new Date(value + "T12:00") >= weekStart();
export function summarize(data) {
  const d = data || INIT;
  const weekMeals = d.meals.filter(x => isThisWeek(x.date)).length;
  const weekWorkouts = d.workouts.filter(x => isThisWeek(x.date) && !x.skipped).length;
  return { openTasks: 0, nextPayment: null, daysToPay: null, latestUpdate: null, flag: d.profile.sensitiveFlag ? "amber" : weekMeals + weekWorkouts ? "green" : "amber", weekMeals, weekWorkouts };
}

/**
 * מוסיף אימונים שיובאו מ-Hevy (ראה lib/hevy-service.mjs) ל-state.workouts הקיים.
 * דווח (Issue #7, P0 המשך): ייבוא "הגיע לעמוד ריק" - השורש האמיתי היה שה-log.exercises
 * (companies/health/history.mjs: exerciseHistory מצפה ל-w.log.exercises[].sets[].{weight,reps},
 * בדיוק כמו finishLive ב-live.mjs) לא היה קיים בצורה הזו בגרסה הקודמת - אימונים שיובאו
 * היו "בלתי נראים" לתצוגות ההתקדמות/היסטוריית התרגילים הקיימות. עכשיו הצורה תואמת בדיוק,
 * כך שאימון מיובא מופיע מיד ב"התקדמות" לצד אימונים שנרשמו ידנית - בלי מסך חדש.
 * אידמפוטנטי בכוונה (דרישת עמית): dedupe לפי hevySourceId היציב של Hevy עצמו - קריאה חוזרת
 * עם אותם אימונים (או לחיצה כפולה על "אישור יבוא") לא יוצרת כפילויות, רק מדווחת כמה נוספו.
 */
export function importHevyWorkouts(state, hevyWorkouts) {
  const d = state || INIT;
  const existingIds = new Set((d.workouts || []).filter(w => w.hevySourceId).map(w => w.hevySourceId));
  const incoming = Array.isArray(hevyWorkouts) ? hevyWorkouts : [];
  const toAdd = incoming.filter(w => w && typeof w.hevySourceId === "string" && !existingIds.has(w.hevySourceId));
  if (!toAdd.length) return { state: d, importedCount: 0, skippedCount: incoming.length };
  const now = new Date().toISOString();
  const entries = toAdd.map(w => ({
    id: uid(), name: w.title || "אימון Hevy", date: w.date || todayISO(), session: null, short: false,
    duration: "", note: "", feeling: "", source: "hevy", hevySourceId: w.hevySourceId, createdAt: now,
    log: {
      startedAt: null, finishedAt: null,
      exercises: (Array.isArray(w.exercises) ? w.exercises : []).map(ex => ({
        name: ex.name, status: "done",
        // type ("normal"/"warmup"/וכו', ראה lib/hevy-service.mjs) מועבר כפי שהוא - נדרש
        // כדי שהתקדמות תרגיל (history.mjs) תוכל להחריג חימום מהשוואה (גל, P1).
        sets: (Array.isArray(ex.sets) ? ex.sets : []).map(s => ({ weight: s.weightKg ?? null, reps: s.reps ?? null, type: s.type || "normal" })),
      })),
    },
  }));
  return { state: { ...d, workouts: [...entries, ...d.workouts] }, importedCount: entries.length, skippedCount: incoming.length - entries.length };
}
