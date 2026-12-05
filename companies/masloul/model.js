import { EMPTY, ensurePlan, atRiskGoals, nextAction, weekKey, weekPriorities } from "./plan.mjs";

export const STORE_KEY = "hq:masloul:v1"; // מפתח אישי (לא משותף): לא נדרש שינוי הרשאות
export const INIT = { goals: [], weeks: {}, days: {}, decisions: [], reviews: [] };

const localISO = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// המנכ"ל קורא רק את זה (כלל 2): כמה עדיפויות פתוחות השבוע, האם משהו מסכן את המסלול, ומה הפעולה הבאה.
export function summarize(data, today = localISO()) {
  const s = ensurePlan(data || EMPTY);
  const risks = atRiskGoals(s, today);
  const openWeekly = weekPriorities(s, weekKey(today)).filter(p => !p.done).length;
  return {
    openTasks: openWeekly, nextPayment: null, daysToPay: null, latestUpdate: null,
    flag: risks.length ? "amber" : "green",
    atRiskCount: risks.length,
    nextAction: s.goals.length ? nextAction(s, today).text : null,
  };
}
