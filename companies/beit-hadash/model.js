export const STORE_KEY = "hq:beit-hadash:v2";

// קטגוריות ברירת מחדל של הצ'ק ליסט (אחרי זה המשתמש מנהל אותן בעצמו).
export const CHECKLIST_GROUPS = ["בקבלת המפתח", "לפני הכניסה", "אחרי הכניסה"];

// קטגוריות ברירת מחדל של ההשראות (אחרי זה המשתמש מנהל אותן בעצמו, כמו קטגוריות הצ'ק ליסט).
export const INSPIRATION_GROUPS = ["מטבח", "סלון", "חדרי שינה", "חדרי רחצה", "חוץ וגינה", "כללי"];

// רשימת התחלה כללית למעבר לדירה חדשה — מזהים קבועים (לא אקראיים), כדי שלא ישתנו בין רינדורים לפני השמירה הראשונה. אפשר למחוק ולהוסיף חופשי.
export const DEFAULT_CHECKLIST = [
  ["בדק בית מקצועי ורישום ליקויים", 0], ["קריאת מונים (מים, חשמל, גז) וצילום", 0], ["קבלת כל המפתחות, השלטים והשלט־רחוק", 0],
  ["העברת חשבונות (חשמל, מים, גז, ארנונה) על שמי", 1], ["ביטוח דירה (מבנה ותכולה)", 1], ["התקנת אינטרנט וטלוויזיה", 1], ["ניקיון אחרי שיפוץ", 1], ["הזמנת הובלה", 1],
  ["עדכון כתובת (משרד הפנים, בנק, ביטוח, עבודה)", 2], ["הכרות עם ועד הבית וקבלת פרטי קשר", 2],
].map(([text, g], i) => ({ id: `cl-${i + 1}`, text, group: CHECKLIST_GROUPS[g], done: false }));

export const INIT = {
  renovationV2: true,
  items: [
    { id: "appliances", name: "מוצרי חשמל", room: "מטבח", category: "מוצרי חשמל", supplierId: "", estimate: 30000, finalCost: 0, status: "בהצעת מחיר", dueDate: "", link: "", note: "חלק מהעלות כבר שולם — יש להזין תשלום ואסמכתה", payments: [], files: [], beforeMove: true, updatedAt: "" },
    { id: "aircon", name: "מיזוג אוויר", room: "מערכות", category: "מיזוג", supplierId: "", estimate: 30000, finalCost: 0, status: "לבחירה", dueDate: "", link: "", note: "", payments: [], files: [], beforeMove: true, updatedAt: "" },
    { id: "flooring", name: "פרקט", room: "סלון", category: "פרקט וריצוף", supplierId: "", estimate: 20000, finalCost: 0, status: "לבחירה", dueDate: "", link: "", note: "", payments: [], files: [], beforeMove: false, updatedAt: "" },
    { id: "carpentry", name: "נגרות", room: "מטבח", category: "נגרות", supplierId: "", estimate: 40000, finalCost: 0, status: "לבחירה", dueDate: "", link: "", note: "", payments: [], files: [], beforeMove: true, updatedAt: "" },
  ],
  suppliers: [],
  milestones: [
    { id: "handover", name: "קבלת מפתח", date: "", status: "דורש אימות", blocker: "יש לאמת שנה ומועד" },
    { id: "move", name: "כניסה לדירה", date: "", status: "דורש אימות", blocker: "יש לאמת שנה ומועד" },
  ],
  documents: [],
  checklist: DEFAULT_CHECKLIST,
  checklistCategories: CHECKLIST_GROUPS, // קטגוריות הצ'ק ליסט; המשתמש מוסיף/מוחק (רק ריקות)
  inspirations: [], // { id, title, description, link, category }
  inspirationCategories: INSPIRATION_GROUPS, // קטגוריות ההשראות; המשתמש מוסיף/מוחק (רק ריקות)
};

// פירוט של רכישה: שורות (דגם, כמות, מחיר, קישור). שורה שנפסלה לא נספרת. רכישה בלי שורות ממשיכה לעבוד כמו קודם.
export const LINE_STATUSES = ["לבדיקה", "בהצעה", "נבחר", "הוזמן", "הגיע", "נפסל"];
export const linesTotal = item => (item?.lines || []).filter(l => l.status !== "נפסל").reduce((sum, l) => sum + Number(l.price || 0) * Math.max(1, Number(l.qty || 1)), 0);
// עלות סופית אם הוזנה, אחרת סכום הפירוט, אחרת ההערכה.
export const itemTotal = item => Number(item?.finalCost || linesTotal(item) || item?.estimate || 0);

export const STANDING_ORDER = "הוראת קבע חודשית";
const pad = n => String(n).padStart(2, "0");
export const isoDay = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const monthIndex = iso => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
// תאריך החיוב בחודש נתון; יום 31 נחתך לסוף החודש (למשל 28 בפברואר).
function chargeDate(index, day) {
  const y = Math.floor(index / 12), mo = index % 12;
  return `${y}-${pad(mo + 1)}-${pad(Math.min(day, new Date(y, mo + 1, 0).getDate()))}`;
}
const validDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "");

// פריסה של הוראת קבע: כמה תשלומים, כמה כבר ירדו נכון להיום, ומה הבא.
// בלי תאריך תשלום ראשון, הפריסה נגזרת אחורה מתאריך הסיום כך שתכסה את היתרה של הפריט (estimated).
export function standingOrder(payment, rest, today = isoDay()) {
  const amount = Number(payment?.amount || 0);
  const from = validDay(payment?.monthlyFrom) ? payment.monthlyFrom : "";
  const until = validDay(payment?.monthlyUntil) ? payment.monthlyUntil : "";
  const none = { paid: 0, scheduled: 0, count: 0, paidCount: 0, start: "", next: "", estimated: false };
  if (amount <= 0) return { ...none, missing: "amount" };
  if (!from && !until) return { ...none, missing: "dates" };
  if (!from && rest <= 0) return { ...none, missing: "from" };
  const day = Number((from || until).slice(8, 10));
  let first, count;
  if (from) {
    first = monthIndex(from);
    // בלי תאריך סיום ההוראה ממשיכה: סופרים רק את מה שכבר ירד.
    count = until ? monthIndex(until) - first + 1 - (chargeDate(monthIndex(until), day) > until ? 1 : 0) : Infinity;
  } else {
    count = Math.ceil(rest / amount);
    first = monthIndex(until) - count + 1;
  }
  count = Math.max(0, count);
  let paidCount = Math.max(0, monthIndex(today) - first + (chargeDate(monthIndex(today), day) <= today ? 1 : 0));
  paidCount = Math.min(paidCount, count);
  const cap = from ? Infinity : rest; // בפריסה משוערת לא עוברים את עלות הפריט
  return {
    paid: Math.min(paidCount * amount, cap),
    scheduled: Math.min(count * amount, cap),
    count: count === Infinity ? 0 : count,
    paidCount,
    start: chargeDate(first, day),
    next: paidCount < count ? chargeDate(first + paidCount, day) : "",
    estimated: !from,
    missing: "",
  };
}

// כל התשלומים של פריט: כמה שולם בפועל, ופריסה לכל הוראת קבע (לפי מזהה התשלום).
export function paymentStatus(item, today = isoDay()) {
  const payments = item?.payments || [];
  const orders = {};
  let paid = 0, committed = 0;
  for (const p of payments) if (p.type !== STANDING_ORDER) paid += Number(p.amount || 0);
  committed = paid;
  // קודם הוראות עם תאריך התחלה ידוע, ואז המשוערות על היתרה שנשארה.
  const standing = payments.filter(p => p.type === STANDING_ORDER).sort((a, b) => Number(!a.monthlyFrom) - Number(!b.monthlyFrom));
  for (const p of standing) {
    const order = standingOrder(p, Math.max(0, itemTotal(item) - committed), today);
    orders[p.id] = order;
    paid += order.paid;
    committed += order.scheduled;
  }
  return { paid, orders };
}

export function summarize(data) {
  const d = data?.renovationV2 ? data : INIT;
  const urgent = d.items.filter(item => item.beforeMove && item.status !== "הושלם");
  const planned = d.items.reduce((sum, item) => sum + itemTotal(item), 0);
  const paid = d.items.reduce((sum, item) => sum + paymentStatus(item).paid, 0);
  return {
    openTasks: urgent.length,
    nextPayment: null,
    daysToPay: null,
    latestUpdate: null,
    flag: urgent.length ? "amber" : "green",
    renovation: { planned, paid, urgent: urgent.length },
  };
}
