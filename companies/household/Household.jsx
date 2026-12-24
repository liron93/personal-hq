"use client";
import { useEffect, useRef, useState } from "react";
import { ShoppingBasket, ChevronDown, Plus, Receipt, Store, X, ScanLine, Tag, Ticket, Eye, EyeOff, History, RefreshCw, Settings } from "lucide-react"; // RotateCcw הוסר - הצ'קבוקס מבטל סימון כשמסירים ✓
import { INK, BG, GREEN, RUST, AMBER, MUTED, LINE, cardStyle, inputStyle, tabBtn } from "@/lib/theme";
import { apiFetch, apiErrorMessage } from "@/lib/api-client.mjs";
import { toN } from "@/lib/format";
import { Sec, Metric, LabeledInput } from "@/lib/ui";
import { useStore } from "@/lib/store";
import { STORE_KEY, INIT, ensureHousehold } from "./model";
import { mergeHousehold } from "./merge.mjs";
import {
  CATEGORIES, PRIORITIES, FILTERS,
  quickAddItem, addItem, updateItem, removeItem, markPurchased, updateHistoryEntry, findActiveDuplicate, findReceiptMatch, lastPromoForProduct,
  groupByRoute, filterEntries, detectCategory, addCategoryKeyword, restoreToList,
  budgetVsActual, budgetTrend, repeatProducts, repeatCategories, pricePerUnit,
  groceryAlerts, INSUFFICIENT_DATA,
  knownStores, logReceipt, updateReceiptImages, removeReceiptRecord, storeTotals, mostPurchasedProducts, mostPurchasedCategories, cheapestStoreSeen,
  monthlyProductBreakdown, nowMonth,
  categoriesOf, addCategory, removeCategory, parseQuickEntry, pastQuantities, monthlyAverages, MAX_CATEGORY_NAME,
  productDisplayName, isGenericIdentity, productHistory, productPriceSummary, knownProducts, identityMismatchWarning, findSimilarProduct, productKey, productMergeCandidates, mergeProductIdentity, rememberedCategory,
} from "./grocery-model";
import { addVoucher, updateVoucher, removeVoucher, remainingAmount, sortVouchers, totalRemaining } from "./vouchers-model";
// רכיב תמונות גנרי, מרחב-משותף, שאול מ"בית חדש" (companies/beit-hadash) בכוונה — ראה תיאור ה-PR:
// אין fallback ל-base64, ו"לא מופעל" הוא ההתנהגות הצפויה כל עוד Storage לא הופעל בפרודקשן.
// ייבוא חוצה-חברות מקובל כאן כי זה widget UI גנרי, לא לוגיקת דומיין; הזזה ל-lib/ תיעשה בנפרד בעתיד.
import ImageAttachments, { ImageStrip, useImageTracker, purgeImages } from "@/companies/beit-hadash/ImageAttachments";
import { imagesOf } from "@/companies/beit-hadash/images";
import css from "./household.module.css";

/*
  משק בית — v1: "סופר" בלבד (רשימת קניות משותפת + היסטוריית רכישות + חיסכון).
  שיתוף בין לירון לליאור: היום (לפני שה-RBAC/workspace routing ב-lib/workspace.js פעיל — ראה
  PR) הנתונים נשמרים תחת company_state לפי המשתמש המחובר, בדיוק כמו כל תת-חברה אחרת כרגע —
  כלומר "משותף" בפועל רק במובן שיש דף אחד; לא שיתוף אמיתי בין שני משתמשים עדיין. זה מתועד
  בפירוט בתיאור ה-PR, ואינו דבר שהומצא כאן: כך עובדות כל תת-החברות היום.
*/

const ils = v => "₪" + Math.round(v || 0).toLocaleString("he-IL");
const round2 = n => Math.round(n * 100) / 100;
/** טקסט לאייקון "מבצע": המבצע כפי שנקרא מהקבלה אם קיים, אחרת (כמה יחידות באותה רכישה,
    גם בלי שהקבלה סימנה הנחה בפירוש) תיאור מחיר ליחידה - ראו lastPromoForProduct. */
const describePromo = entry => {
  if (!entry) return "";
  if (entry.promo) return entry.promo;
  const perUnit = pricePerUnit(entry);
  return perUnit != null ? `${entry.qty} יח' ב-${ils(entry.price)} (${ils(perUnit)} ליח')` : "";
};
const FILTER_LABEL = { all: "הכול", need: "צריך לקנות", purchased: "נרכש" };
const PRIORITY_COLOR = { "דחוף": RUST, "חשוב": AMBER, "רגיל": MUTED };
const ALERT_COLOR = { critical: RUST, warning: AMBER, info: MUTED };

/** מכווץ תמונה (canvas, לא ספרייה חיצונית) לפני שליחה לסריקת AI - תמונת טלפון גולמית יכולה
    להיות 5-10MB, מיותר ויקר לשלוח ככה. maxDim=1600 מספיק לקריאת טקסט על קבלה. מחזיר base64
    בלי ה-prefix של data URL (זה מה ש-lib/receipt-scan-service.mjs מצפה לקבל). */
function compressReceiptImage(file, maxDim = 1600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => {
        if (!blob) { reject(new Error("compress failed")); return; }
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(blob);
      }, "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image load failed")); };
    img.src = url;
  });
}

function Pill({ color, children }) {
  return <span style={{ fontSize: 13, color: BG, background: color, borderRadius: 2, padding: "2px 9px", whiteSpace: "nowrap" }}>{children}</span>;
}

/** בורר כמות עם +/- בשורה עצמה - במקום שדה כמות (וגם יחידה, שהוסרה) שהיו רק בלשונית
    העריכה שנפתחת; פידבק מפורש שזה לא נוח. ברירת המחדל המוצגת היא 1 (גם כש-item.qty
    עדיין null בפועל) - לא יורד מתחת ל-1 מהכפתורים (למחוק פריט שלא רוצים יותר, לא "0"). */
function QtyStepper({ qty, onChange, past = [] }) {
  const value = qty ?? 1;
  // אפשר להקליד מספר ישירות (18 ביצים בלי 17 לחיצות), או לבחור כמות שכבר קניתם בעבר.
  const [draft, setDraft] = useState(null);
  const commit = () => { const n = Math.floor(toN(draft)); setDraft(null); if (n >= 1 && n !== value) onChange(n); };
  const chips = past.filter(n => n > 1 && n !== value);
  return (
    <div onClick={e => e.stopPropagation()} style={{ display: "flex", alignItems: "center", gap: 4 }}>
      <button type="button" aria-label="הפחתת כמות" disabled={value <= 1} onClick={() => onChange(value - 1)}
        style={{ width: 22, height: 22, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, fontSize: 14, lineHeight: 1, color: value <= 1 ? MUTED : INK, opacity: value <= 1 ? 0.5 : 1, cursor: value <= 1 ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
        −
      </button>
      <input aria-label="כמות" inputMode="numeric" value={draft ?? value} onFocus={e => { setDraft(String(value)); e.target.select(); }}
        onChange={e => setDraft(e.target.value)} onBlur={() => draft !== null && commit()} onKeyDown={e => { if (e.key === "Enter") e.target.blur(); }}
        style={{ width: 34, height: 22, border: `1px solid ${LINE}`, borderRadius: 2, textAlign: "center", fontSize: 16, fontFamily: "inherit", padding: 0, background: "transparent", color: INK }} />
      <button type="button" aria-label="הוספת כמות" onClick={() => onChange(value + 1)}
        style={{ width: 22, height: 22, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, fontSize: 14, lineHeight: 1, color: INK, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
        +
      </button>
      {chips.map(n => (
        <button key={n} type="button" onClick={() => onChange(n)} aria-label={`כמות ${n}, כמו בקנייה קודמת`}
          style={{ height: 22, padding: "0 8px", border: `1px dashed ${LINE}`, background: "transparent", borderRadius: 11, fontSize: 12, color: MUTED, cursor: "pointer", fontFamily: "inherit" }}>{n}</button>
      ))}
    </div>
  );
}

/** שורת פריט: תצוגה מקופלת + טופס עריכה מלא (קטגוריה, עדיפות, הערה) בפתיחה. כמות מוצגת
    ונערכת תמיד עם QtyStepper בשורה עצמה, לא בלשונית - ואין יותר שדה "יחידה" בכלל
    (פידבק מפורש: לא נחוץ). סימון "נרכש" עם צ'קבוקס בצד ימין לשם - לא ג'סטורת גרירה (ראו
    היסטוריה ב-git log: כמה ניסיונות סליידר בהשראת iOS Messages לא עבדו אמין על מכשיר
    אמיתי; פידבק מפורש לעבור לצ'קבוקס פשוט וודאי). סימון = onPurchase; ביטול סימון על
    פריט שכבר נרכש (סומן בטעות) = onRestore - אותו צ'קבוקס, שני הכיוונים. לחיצה ארוכה
    על השם פותחת עריכה שלו (פידבק מפורש - לא הייתה דרך לשנות שם פריט קיים); הקשה רגילה
    עדיין פותחת/סוגרת את לשונית העריכה. */
const NAME_LONG_PRESS_MS = 500;
const NAME_PRESS_CANCEL_PX = 8; // תזוזה מעבר לזה תוך כדי לחיצה = לא לחיצה ארוכה, לא לפתוח עריכה

/**
 * "כרטיס פריט" (Issue #7, P0 זיהוי מוצר): מחיר אחרון, הכי נמוך שראינו (רק לאותה זהות מוצר
 * בדיוק - productKey, לא שם בלבד) + איפה/מתי, והיסטוריה קצרה. identity = הפריט/רשומת
 * ההיסטוריה שנלחצו (יש להם name/brand/variant). generic (בלי מותג/וריאנט) מצוין במפורש -
 * לא בשקט, לפי דרישת עמית: "אם זה פריט כללי, ציין במפורש שההשוואה כללית".
 */
function ProductCard({ identity, history, onClose }) {
  const displayName = productDisplayName(identity);
  const summary = productPriceSummary(history, identity);
  const recent = productHistory(history, identity, { limit: 8 });
  const fmt = iso => new Date(iso).toLocaleDateString("he-IL");
  return (
    <div role="dialog" aria-modal="true" aria-label={`כרטיס מוצר: ${displayName}`} onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 80, background: "rgba(10,16,13,.45)", display: "grid", placeItems: "center", padding: 12 }}>
      <div onClick={e => e.stopPropagation()} style={{ ...cardStyle, background: BG, padding: 16, maxWidth: 420, width: "100%", maxHeight: "80vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 16, overflowWrap: "anywhere" }}>{displayName}</h3>
          <button type="button" aria-label="סגירת כרטיס המוצר" onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", flexShrink: 0 }}><X size={18} /></button>
        </div>
        {summary.generic && (
          <p style={{ fontSize: 12, color: MUTED, margin: "0 0 10px", lineHeight: 1.5 }}>
            פריט כללי (בלי מותג/גודל ספציפי שהוזן) — ההשוואה כאן כללית, לא בהכרח לאותו מוצר מדויק בכל פעם.
          </p>
        )}
        {summary.count === 0 ? (
          <p style={{ fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — אין עדיין רכישה עם מחיר תקין למוצר הזה.</p>
        ) : (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <Metric label="מחיר אחרון" value={ils(summary.last.price)} sub={`${summary.last.store || "חנות לא ידועה"} · ${fmt(summary.last.purchasedAt)}`} />
            <Metric label="הכי נמוך שראינו" value={ils(summary.lowest.price)} sub={`${summary.lowest.store || "חנות לא ידועה"} · ${fmt(summary.lowest.purchasedAt)}`} color={GREEN} />
          </div>
        )}
        <div style={{ fontSize: 12, color: MUTED, marginBottom: 4 }}>היסטוריה אחרונה</div>
        {recent.length === 0 ? (
          <p style={{ fontSize: 13, color: MUTED }}>אין היסטוריה עדיין.</p>
        ) : recent.map(h => (
          <div key={h.id} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ color: MUTED, flexShrink: 0 }}>{fmt(h.purchasedAt)}{h.store ? ` · ${h.store}` : ""}</span>
            <span style={{ flexShrink: 0 }}>{h.price != null ? ils(h.price) : "אין מחיר"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ItemRow({ categories, item, onUpdate, onDelete, onPurchase, onRestore, purchased, lastPromo, history }) {
  const [showCard, setShowCard] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [price, setPrice] = useState(item.price ?? "");
  const [store, setStore] = useState(item.store ?? "");
  const [showPromo, setShowPromo] = useState(false);
  // פריט שנרכש: אם יש promo מפורש או שנרכשו כמה יחידות יחד (גם בלי סימון מבצע מפורש) -
  // שייך ישירות לרשומת ההיסטוריה הזו. פריט פעיל (עדיין לא נרכש): אין לו נתונים משלו עדיין -
  // lastPromo הוא מה שהתקבל מההיסטוריה (ראה lastPromoForProduct, אותו קריטריון בדיוק).
  const purchasedWorthShowing = item.promo || (item.qty > 1 && item.price != null);
  const promoInfo = purchased ? (purchasedWorthShowing ? { promo: item.promo, qty: item.qty, price: item.price, purchasedAt: item.purchasedAt, store: item.store } : null) : lastPromo;
  // לחיצה ארוכה על השם פותחת עריכה שלו - פידבק מפורש (אין דרך אחרת לשנות שם פריט קיים).
  // לא ג'סטורת גרירה/כיוון - רק טיימר, בלי כל מחלקת הבאגים שהייתה עם הסליידר. תזוזה קטנה
  // בזמן הלחיצה (למשל תחילת גלילה) מבטלת את הטיימר כרגיל, בלי להתערב בגלילה עצמה.
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(item.name);
  const pressTimerRef = useRef(null);
  const pressStartRef = useRef(null);
  const clearPressTimer = () => { if (pressTimerRef.current) { clearTimeout(pressTimerRef.current); pressTimerRef.current = null; } };
  const onNamePointerDown = e => {
    if (editingName) return;
    pressStartRef.current = { x: e.clientX, y: e.clientY };
    clearPressTimer();
    pressTimerRef.current = setTimeout(() => { pressTimerRef.current = null; setNameDraft(item.name); setEditingName(true); }, NAME_LONG_PRESS_MS);
  };
  const onNamePointerMove = e => {
    const start = pressStartRef.current;
    if (!start || !pressTimerRef.current) return;
    if (Math.abs(e.clientX - start.x) > NAME_PRESS_CANCEL_PX || Math.abs(e.clientY - start.y) > NAME_PRESS_CANCEL_PX) clearPressTimer();
  };
  const saveNameEdit = () => {
    const trimmed = nameDraft.trim();
    setEditingName(false);
    if (trimmed && trimmed !== item.name) onUpdate(item.id, { name: trimmed });
  };
  const cancelNameEdit = () => { setEditingName(false); setNameDraft(item.name); };

  return (
    <div style={{ borderBottom: `1px solid ${LINE}`, padding: "10px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <label
          style={{ display: "flex", alignItems: "center", padding: 8, margin: -8, cursor: "pointer", flexShrink: 0 }}
          aria-label={purchased ? `שחזור ${item.name} לרשימת הקניות (סומן בטעות)` : `סימון ${item.name} כנרכש`}
        >
          <input type="checkbox" checked={purchased} onChange={() => (purchased ? onRestore(item.id) : onPurchase(item.id))} style={{ width: 20, height: 20 }} />
        </label>
        <div style={{ minWidth: 0, flex: 1 }}>
          {editingName ? (
            <input
              autoFocus className="hq-field" value={nameDraft} onChange={e => setNameDraft(e.target.value)}
              onBlur={saveNameEdit}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); saveNameEdit(); } else if (e.key === "Escape") { e.preventDefault(); cancelNameEdit(); } }}
              onClick={e => e.stopPropagation()}
              style={{ ...inputStyle, width: "100%", fontSize: 16, border: `1px solid ${LINE}`, borderRadius: 2, padding: "4px 6px" }}
            />
          ) : (
            <div
              style={{ cursor: "pointer", WebkitTouchCallout: "none", userSelect: "none", WebkitUserSelect: "none" }}
              onClick={() => setOpen(o => !o)}
              onPointerDown={onNamePointerDown} onPointerMove={onNamePointerMove} onPointerUp={clearPressTimer} onPointerCancel={clearPressTimer}
            >
              <div style={{ fontSize: 16, overflowWrap: "anywhere", textDecoration: purchased ? "line-through" : "none", opacity: purchased ? 0.55 : 1 }}>
                {item.name}
              </div>
            </div>
          )}
          {(item.brand || item.variant) && (
            <div style={{ fontSize: 12, color: MUTED, marginTop: 2, overflowWrap: "anywhere" }}>{[item.brand, item.variant].filter(Boolean).join(" · ")}</div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 4 }}>
            <Pill color={INK}>{item.category}</Pill>
            {!purchased && <Pill color={PRIORITY_COLOR[item.priority] || MUTED}>{item.priority}</Pill>}
            {!purchased && <QtyStepper qty={item.qty} past={pastQuantities(history, item)} onChange={q => onUpdate(item.id, { qty: q })} />}
            {purchased && item.price != null && <Pill color={GREEN}>{ils(item.price)}</Pill>}
            {purchased && item.store && <Pill color={MUTED}>{item.store}</Pill>}
            {promoInfo && (
              <button type="button" onClick={() => setShowPromo(s => !s)}
                aria-label={purchased ? "המבצע ברכישה הזו" : "המבצע האחרון שראינו במוצר הזה"}
                style={{ display: "inline-flex", alignItems: "center", gap: 3, border: "none", background: "transparent", color: AMBER, cursor: "pointer", fontSize: 12, padding: 0, fontFamily: "inherit" }}>
                <Tag size={13} /> מבצע
              </button>
            )}
            {history && (
              <button type="button" onClick={() => setShowCard(true)}
                aria-label={`כרטיס מוצר והיסטוריית מחיר של ${item.name}`}
                style={{ display: "inline-flex", alignItems: "center", gap: 3, border: "none", background: "transparent", color: MUTED, cursor: "pointer", fontSize: 12, padding: 0, fontFamily: "inherit" }}>
                <History size={13} /> היסטוריית מחיר
              </button>
            )}
          </div>
          {showPromo && promoInfo && (
            <div style={{ fontSize: 12, color: MUTED, marginTop: 4 }}>
              {describePromo(promoInfo)}
              {!purchased && (promoInfo.store || promoInfo.purchasedAt) && (
                <> · בפעם האחרונה{promoInfo.store ? ` ב${promoInfo.store}` : ""}{promoInfo.purchasedAt ? ` (${new Date(promoInfo.purchasedAt).toLocaleDateString("he-IL")})` : ""}</>
              )}
            </div>
          )}
          {item.note && <div style={{ fontSize: 14, color: MUTED, marginTop: 4, overflowWrap: "anywhere" }}>{item.note}</div>}
        </div>
        <button aria-label={open ? "כיווץ" : "הרחבה"} onClick={() => setOpen(o => !o)} style={{ border: "none", background: "transparent", cursor: "pointer", width: 32, height: 32, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <ChevronDown size={14} color={MUTED} style={{ transform: open ? "rotate(180deg)" : "none" }} />
        </button>
      </div>

      {open && !purchased && (
        <div style={{ marginTop: 10, marginRight: 4, display: "grid", gap: 8 }}>
          <div>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>קטגוריה</div>
            <select value={item.category} onChange={e => onUpdate(item.id, { category: e.target.value })} className="hq-field" style={{ ...inputStyle, width: "100%" }}>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>עדיפות</div>
            <select value={item.priority} onChange={e => onUpdate(item.id, { priority: e.target.value })} className="hq-field" style={{ ...inputStyle, width: "100%" }}>
              {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <LabeledInput label="מותג (אופציונלי)" text value={item.brand || ""} onBlur={v => onUpdate(item.id, { brand: v })} />
            <LabeledInput label="גודל/וריאנט (אופציונלי)" text value={item.variant || ""} onBlur={v => onUpdate(item.id, { variant: v })} />
          </div>
          <LabeledInput label="הערה" text value={item.note} onBlur={v => onUpdate(item.id, { note: v })} />
          {!confirmDel ? (
            <button onClick={() => setConfirmDel(true)} style={{ fontSize: 12, color: RUST, background: "none", border: "none", cursor: "pointer", textAlign: "right", padding: 0, fontFamily: "inherit" }}>
              מחק פריט
            </button>
          ) : (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: RUST }}>למחוק לצמיתות?</span>
              <button onClick={() => onDelete(item.id)} style={{ fontSize: 12, color: BG, background: RUST, border: "none", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>מחק</button>
              <button onClick={() => setConfirmDel(false)} style={{ fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>ביטול</button>
            </div>
          )}
        </div>
      )}

      {open && purchased && (
        <div style={{ marginTop: 10, marginRight: 4, display: "grid", gap: 8 }}>
          {/* שם המוצר ניתן לתיקון גם ברכישה שכבר נרשמה - למשל אם הוזן בטעות, או כדי לאחד
              עם השם שמשתמשים בו היום (דווח: לירון רצה דרך גלויה לתקן, לא רק long-press
              על השם עצמו, שקיים גם הוא אבל לא גלוי/ידוע). שם ריק לא נשמר - מתעלמים בשקט. */}
          <LabeledInput label="שם המוצר" text value={item.name} onBlur={v => { const n = v.trim(); if (n) onUpdate(item.id, { name: n }); }} />
          <div style={{ display: "flex", gap: 8 }}>
            <LabeledInput label="מותג (אופציונלי)" text value={item.brand || ""} onBlur={v => onUpdate(item.id, { brand: v })} />
            <LabeledInput label="גודל/וריאנט (אופציונלי)" text value={item.variant || ""} onBlur={v => onUpdate(item.id, { variant: v })} />
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", minWidth: 0 }}>
            <LabeledInput label="מחיר בפועל (₪)" value={price} onBlur={v => { setPrice(v); onUpdate(item.id, { price: toN(v) || null }); }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>חנות</div>
              <input className="hq-field" list="household-known-stores" value={store} onChange={e => setStore(e.target.value)}
                onBlur={e => onUpdate(item.id, { store: e.target.value })} placeholder="איפה קניתם?"
                style={{ ...inputStyle, minWidth: 0, width: 140 }} />
            </div>
            <span style={{ fontSize: 11, color: MUTED, paddingBottom: 8 }}>
              {new Date(item.purchasedAt).toLocaleDateString("he-IL")}
            </span>
          </div>
        </div>
      )}
      {showCard && <ProductCard identity={item} history={history || []} onClose={() => setShowCard(false)} />}
    </div>
  );
}

// השלמה אוטומטית משלנו במקום <datalist>: ב-datalist במובייל ההצעות לא מופיעות/נפתחות בצד שמאל.
function NameSuggest({ names, value, onChange, onPick, onEnter, ...rest }) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);
  const closeTimer = useRef(null);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const pick = n => { clearTimeout(closeTimer.current); onPick(n); setOpen(false); inputRef.current?.focus(); };
  const q = value.trim();
  const matches = q ? names.filter(n => n !== q && n.includes(q)).slice(0, 6) : [];
  return (
    <div className={css.suggestWrap}>
      {/* דווח (Liron): במובייל לחיצה על הצעה לא עשתה כלום - ה-blur של השדה סגר את הרשימה לפני שה-click הגיע.
          לכן: mousedown על הצעה לא מוריד פוקוס, והסגירה ב-blur מתעכבת מעט כדי שהבחירה תספיק לקרות. */}
      <input {...rest} ref={inputRef} autoComplete="off" value={value} onChange={e => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => { closeTimer.current = setTimeout(() => setOpen(false), 200); }}
        onKeyDown={e => { if (e.key === "Enter") { setOpen(false); onEnter && onEnter(); } }} />
      {open && matches.length > 0 && (
        <ul className={css.suggestList} role="listbox">
          {matches.map(n => <li key={n}><button type="button" role="option" onMouseDown={e => e.preventDefault()} onClick={() => pick(n)}>{n}</button></li>)}
        </ul>
      )}
    </div>
  );
}

function QuickAdd({ items, names, recent, onQuickAdd, onOpenForm }) {
  const [name, setName] = useState("");
  // אזהרה לפני הוספה כפולה בטעות, במקום ליצור שורה כפולה בשקט - פידבק מפורש. חוסמת
  // בפועל (submit לא מוסיף) - הכפילות עצמה עדיין קיימת ברשימה, מוטב לכוון לשנות כמות שם.
  const parsed = parseQuickEntry(name, names);
  const duplicate = name.trim() ? findActiveDuplicate(items, parsed.name) : null;
  const submit = () => { if (!name.trim() || duplicate) return; onQuickAdd(name); setName(""); };
  return (
    <section className={css.quickCapture}>
      <label htmlFor="grocery-quick-add">להוסיף לרשימה</label>
      <div className={css.quickCaptureRow}>
        <NameSuggest names={names} className="hq-field" placeholder="פריט, למשל: ביצים 18" value={name}
          id="grocery-quick-add" onChange={setName} onPick={setName} onEnter={submit}
          style={{ ...inputStyle, minWidth: 0 }} />
        <button onClick={submit} aria-label="הוסף פריט" className={css.quickAddButton}>
          <Plus size={17} />הוספה
        </button>
        <button onClick={onOpenForm} className={css.detailsButton}>
          פרטים
        </button>
      </div>
      {!duplicate && parsed.qty && <p style={{ color: MUTED, fontSize: 12, margin: "6px 0 0" }}>יתווסף: {parsed.name} × {parsed.qty}</p>}
      {duplicate && <p role="alert" style={{ color: RUST, fontSize: 12, margin: "6px 0 0" }}>"{duplicate.name}" כבר קיים ברשימה - אפשר לשנות כמות בשורה הקיימת במקום להוסיף שוב.</p>}
      {recent.length > 0 && <div className={css.recentItems}><span>קניתם לאחרונה:</span>{recent.map(item => <button key={item} type="button" onClick={() => onQuickAdd(item)} disabled={Boolean(findActiveDuplicate(items, item))}>{item}</button>)}</div>}
    </section>
  );
}

function FullAddForm({ categories, customCategories, dict, items, history, known, names, onAdd, onClose }) {
  const [f, setF] = useState({ name: "", qty: "", category: "", priority: "רגיל", note: "", brand: "", variant: "" });
  const detected = f.name.trim() ? rememberedCategory({ items, history, customCategories }, f.name) || detectCategory(f.name, dict, categories) : "";
  const duplicate = f.name.trim() ? findActiveDuplicate(items, f.name, { brand: f.brand, variant: f.variant }) : null;
  // דווח (Liron): אותו מוצר נרשם בכמה ניסוחים ("אפונה עדינה" מול "אפונה עדינה קפואה")
  // ופוצל בטעות להיסטוריות נפרדות. לא ממזגים בשקט - רק מציעים, עם אישור מפורש.
  const similar = !duplicate && f.name.trim() ? findSimilarProduct(known, f.name, { brand: f.brand, variant: f.variant }) : null;
  const useSimilar = () => setF(s => ({ ...s, name: similar.name, brand: similar.brand || "", variant: similar.variant || "" }));
  const submit = () => {
    if (!f.name.trim() || duplicate) return;
    onAdd({ name: f.name, qty: toN(f.qty) || null, category: f.category || undefined, priority: f.priority, note: f.note, brand: f.brand, variant: f.variant });
    onClose();
  };
  return (
    <div style={{ ...cardStyle, padding: 14 }}>
      <div style={{ display: "grid", gap: 8 }}>
        <NameSuggest names={names} className="hq-field" placeholder="שם פריט" value={f.name} onChange={v => setF(s => ({ ...s, name: v }))} onPick={v => setF(s => ({ ...s, name: v }))} style={inputStyle} />
        {duplicate && <p role="alert" style={{ color: RUST, fontSize: 12, margin: 0 }}>"{duplicate.name}" כבר קיים ברשימה (אותו שם, מותג וגודל) - אפשר לשנות כמות בשורה הקיימת במקום להוסיף שוב.</p>}
        {similar && (
          <div style={{ fontSize: 12, color: INK, background: BG, border: `1px solid ${LINE}`, borderRadius: 2, padding: "6px 8px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ flex: 1, minWidth: 0 }}>כבר קיים פריט דומה: "{productDisplayName(similar)}" - זה אותו מוצר?</span>
            <button type="button" onClick={useSimilar} style={{ border: "none", background: "transparent", color: GREEN, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit", fontSize: 12, flexShrink: 0 }}>כן, זה אותו</button>
          </div>
        )}
        <input className="hq-field" placeholder="כמות" value={f.qty} onChange={e => setF(s => ({ ...s, qty: e.target.value }))} style={inputStyle} />
        <div style={{ display: "flex", gap: 8 }}>
          <input className="hq-field" placeholder="מותג (אופציונלי)" value={f.brand} onChange={e => setF(s => ({ ...s, brand: e.target.value }))} style={{ ...inputStyle, flex: 1 }} />
          <input className="hq-field" placeholder="גודל/וריאנט (אופציונלי)" value={f.variant} onChange={e => setF(s => ({ ...s, variant: e.target.value }))} style={{ ...inputStyle, flex: 1 }} />
        </div>
        <p style={{ fontSize: 11, color: MUTED, margin: 0, lineHeight: 1.5 }}>מותג/גודל עוזרים להשוות מחיר נכון בין רכישות אמיתיות של אותו מוצר, במקום לערבב מוצרים שונים עם שם דומה (למשל "מגבונים" ממותגים שונים).</p>
        <div>
          <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>קטגוריה {f.category ? "" : detected && `(זוהה אוטומטית: ${detected})`}</div>
          <select value={f.category} onChange={e => setF(s => ({ ...s, category: e.target.value }))} className="hq-field" style={{ ...inputStyle, width: "100%" }}>
            <option value="">זיהוי אוטומטי</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>עדיפות</div>
          <select value={f.priority} onChange={e => setF(s => ({ ...s, priority: e.target.value }))} className="hq-field" style={{ ...inputStyle, width: "100%" }}>
            {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <input className="hq-field" placeholder="הערה" value={f.note} onChange={e => setF(s => ({ ...s, note: e.target.value }))} style={inputStyle} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={submit} style={{ flex: 1, border: "none", background: INK, color: BG, borderRadius: 2, padding: "8px 0", cursor: "pointer", fontFamily: "inherit" }}>הוסף</button>
          <button onClick={onClose} style={{ flex: 1, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "8px 0", cursor: "pointer", fontFamily: "inherit" }}>ביטול</button>
        </div>
      </div>
    </div>
  );
}

// קיפול הקטגוריות הוא העדפה של המכשיר (לא משותף): מה שאני מקפל לא משנה את מה שבן/בת הזוג רואים.
const COLLAPSED_KEY = "household-collapsed-v1";
function useCollapsed() {
  const [list, setList] = useState(() => {
    try { const v = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY)); return Array.isArray(v) ? v : []; } catch { return []; }
  });
  const save = fn => setList(prev => {
    const next = fn(prev);
    try { window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next)); } catch { /* אחסון חסום: הקיפול נשמר רק עד הרענון */ }
    return next;
  });
  return [list, c => save(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c])), all => save(() => all), c => save(p => p.filter(x => x !== c))];
}

function CategoryManager({ custom, categories, onAdd, onRemove }) {
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState(null);
  const exists = categories.includes(name.trim());
  const submit = () => { if (!name.trim() || exists) return; onAdd(name); setName(""); };
  return (
    <div style={{ ...cardStyle, padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <input className="hq-field" aria-label="שם קטגוריה חדשה" placeholder="קטגוריה חדשה, למשל: מאפים" maxLength={MAX_CATEGORY_NAME} value={name}
          onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") submit(); }} style={{ ...inputStyle, flex: 1, minWidth: 0, fontSize: 16 }} />
        <button type="button" onClick={submit} disabled={!name.trim() || exists} className={css.toolbarButton}>הוספה</button>
      </div>
      {exists && <p style={{ fontSize: 12, color: MUTED, margin: 0 }}>הקטגוריה כבר קיימת.</p>}
      <Sec title="קטגוריות שהוספתם" />
      {custom.length === 0 && <p style={{ fontSize: 13, color: MUTED, margin: 0 }}>עוד לא הוספתם קטגוריות.</p>}
      {custom.map(c => (
        <div key={c.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 14 }}>
          <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{c.name}</span>
          {confirm === c.name
            ? <button type="button" onClick={() => { onRemove(c.name); setConfirm(null); }} className={css.toolbarButton} style={{ color: RUST }}>למחוק? הפריטים יעברו ל"אחר"</button>
            : <button type="button" onClick={() => setConfirm(c.name)} aria-label={`מחיקת הקטגוריה ${c.name}`} className={css.toolbarButton}><X size={14} /></button>}
        </div>
      ))}
      <p style={{ fontSize: 12, color: MUTED, margin: 0 }}>כדי להעביר פריט לקטגוריה: פתחו אותו ובחרו קטגוריה. בפעם הבאה הוא ייכנס אליה לבד.</p>
      <Sec title="קטגוריות קבועות" />
      <p style={{ fontSize: 13, color: MUTED, margin: 0, lineHeight: 1.7 }}>{categories.filter(c => !custom.some(x => x.name === c)).join(" · ")}</p>
    </div>
  );
}

function MonthlyAverages({ history }) {
  const [all, setAll] = useState(false);
  const data = monthlyAverages(history);
  const rows = all ? data.rows : data.rows.slice(0, 15);
  return (
    <>
      <Sec title="ממוצע חודשי" />
      <div style={cardStyle}>
        {data.rows.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — סמנו פריטים כנרכשו כדי לבנות ממוצע.</div>}
        {data.rows.length > 0 && <div style={{ fontSize: 12, color: MUTED, padding: "6px 0" }}>
          {data.partial ? "עדיין אין חודש מלא של נתונים, לכן זה לפי החודש הנוכחי בלבד." : `לפי ${data.months === 1 ? "חודש מלא אחד" : `${data.months} חודשים מלאים`}.`}
          {data.avgSpend != null && ` הוצאה מתועדת בממוצע: ${ils(data.avgSpend)} בחודש.`}
        </div>}
        {rows.map(r => (
          <div key={r.key} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{r.name}</span>
            <span style={{ color: MUTED, flexShrink: 0, textAlign: "left" }}>{r.avgQty} יח׳ · {r.avgPurchases} קניות{!data.partial && ` · החודש: ${r.thisMonth}`}</span>
          </div>
        ))}
        {data.rows.length > 15 && <button type="button" onClick={() => setAll(a => !a)} className={css.toolbarButton} style={{ margin: "8px 0" }}>{all ? "הצג פחות" : `הצג הכל (${data.rows.length})`}</button>}
      </div>
    </>
  );
}

function ShoppingList({ g, setGrocery }) {
  const [filter, setFilter] = useState("need");
  const [view, setView] = useState("route"); // route (מסלול קנייה) | flat (רשימה שטוחה)
  const [showFullForm, setShowFullForm] = useState(false);

  const [collapsed, toggleCategory, setAllCollapsed, expandCategory] = useCollapsed();
  const categories = categoriesOf(g);

  const patch = fn => setGrocery(fn);
  // פריט שנוסף לקטגוריה מקופלת פותח אותה, כדי שלא ייראה כאילו ההוספה לא עבדה.
  const onQuickAdd = name => {
    const added = quickAddItem(g, name).items[g.items.length];
    if (added) expandCategory(added.category);
    patch(prev => quickAddItem(prev, name));
  };
  // בחירת קטגוריה ידנית (בטופס המלא) "מלמדת" את המילון האוטומטי לפעם הבאה — זה מה שהופך אותו לעריכה.
  const onAdd = fields => patch(prev => {
    const next = addItem(prev, fields);
    return fields.category ? { ...next, categoryDict: addCategoryKeyword(next.categoryDict, fields.name, fields.category, categoriesOf(prev)) } : next;
  });
  const onUpdate = (id, p) => patch(prev => {
    const next = updateItem(prev, id, p);
    const item = p.category && prev.items.find(i => i.id === id);
    return item ? { ...next, categoryDict: addCategoryKeyword(next.categoryDict, item.name, p.category, categoriesOf(prev)) } : next;
  });
  const onDelete = id => patch(prev => removeItem(prev, id));
  const onPurchase = id => patch(prev => markPurchased(prev, id));
  const onRestore = id => patch(prev => restoreToList(prev, id));
  const onUpdatePurchased = (id, p) => patch(prev => updateHistoryEntry(prev, id, p));

  const entries = filterEntries(g, filter);
  const activeCount = g.items.length;
  const routeGroups = groupByRoute(g.items, categories);
  const allCollapsed = routeGroups.length > 0 && routeGroups.every(x => collapsed.includes(x.category));
  const productNames = [...new Set(knownProducts(g).map(p => p.name))];
  const recentItems = [...g.history].sort((a,b) => String(b.purchasedAt||"").localeCompare(String(a.purchasedAt||""))).reduce((names,item) => item.name && !names.includes(item.name) ? [...names,item.name] : names,[]).slice(0,6);

  return (
    <div className={css.groceryWorkspace}>
      <section className={css.groceryHero}>
        <div><p>רשימת קניות משותפת</p><h3>הקנייה הבאה</h3><span>{activeCount ? `${activeCount} פריטים מחכים ברשימה` : "הרשימה פנויה — אפשר להוסיף מה שחסר."}</span></div>
        <div className={css.groceryCount}><b>{activeCount}</b><span>פריטים</span></div>
      </section>

      <QuickAdd items={g.items} names={productNames} recent={recentItems} onQuickAdd={onQuickAdd} onOpenForm={() => setShowFullForm(s => !s)} />
      {showFullForm && <FullAddForm categories={categories} customCategories={g.customCategories} dict={g.categoryDict} items={g.items} history={g.history} known={knownProducts(g)} names={productNames} onAdd={onAdd} onClose={() => setShowFullForm(false)} />}
      <datalist id="household-known-stores">{knownStores(g).map(s => <option key={s} value={s} />)}</datalist>

      <div className={css.listToolbar}>
        {FILTERS.map(f => (
          <button key={f} onClick={() => setFilter(f)} style={tabBtn(filter === f)}>{FILTER_LABEL[f]}</button>
        ))}
        <div className={css.toolbarSpacer} />
        <button onClick={() => setView(v => (v === "route" ? "flat" : "route"))} style={{ fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "0 10px", height: 34, cursor: "pointer", fontFamily: "inherit" }}>
          {view === "route" ? "תצוגה: לפי מסלול קנייה" : "תצוגה: רשימה שטוחה"}
        </button>
        {filter === "need" && view === "route" && routeGroups.length > 1 && (
          <button type="button" onClick={() => setAllCollapsed(allCollapsed ? [] : routeGroups.map(x => x.category))} className={css.toolbarButton}>{allCollapsed ? "פתח הכל" : "כווץ הכל"}</button>
        )}
      </div>

      {filter === "need" && view === "route" ? (
        routeGroups.length === 0 ? (
          <div style={{ ...cardStyle, padding: 16, fontSize: 14, color: MUTED, lineHeight: 1.7 }}>אין פריטים ברשימה. הוסיפו פריט למעלה.</div>
        ) : routeGroups.map(({ category, items }) => (
          <div key={category} style={{ marginBottom: 4 }}>
            <button type="button" className={css.categoryHeader} aria-expanded={!collapsed.includes(category)} onClick={() => toggleCategory(category)}>
              <ChevronDown size={16} style={{ transform: collapsed.includes(category) ? "rotate(90deg)" : "none" }} />
              <span>{category}</span><b>{items.length}</b>
            </button>
            {!collapsed.includes(category) && <div style={{ ...cardStyle, borderRadius: 14, boxShadow: "0 3px 12px rgba(16,24,40,.06)" }}>
              {items.map(item => <ItemRow key={item.id} categories={categories} item={item} purchased={false} onUpdate={onUpdate} onDelete={onDelete} onPurchase={onPurchase} onRestore={onRestore} lastPromo={lastPromoForProduct(g.history, item)} history={g.history} />)}
            </div>}
          </div>
        ))
      ) : (
        <div style={{ ...cardStyle, borderRadius: 14, boxShadow: "0 3px 12px rgba(16,24,40,.06)" }}>
          {entries.length === 0 && <div style={{ padding: 16, fontSize: 14, color: MUTED, lineHeight: 1.7 }}>אין פריטים להצגה בפילטר הזה.</div>}
          {entries.map(item => (
            <ItemRow key={`${item.purchased ? "h" : "i"}-${item.id}`} categories={categories} item={item} purchased={item.purchased}
              onUpdate={item.purchased ? onUpdatePurchased : onUpdate} onDelete={onDelete} onPurchase={onPurchase} onRestore={onRestore}
              lastPromo={item.purchased ? null : lastPromoForProduct(g.history, item)} history={g.history} />
          ))}
        </div>
      )}
    </div>
  );
}

function Savings({ g, setGrocery }) {
  const bva = budgetVsActual(g);
  const trend = budgetTrend(g.history);
  const alerts = groceryAlerts(g);
  const repProducts = repeatProducts(g.history).slice(0, 8);
  const repCats = repeatCategories(g.history).slice(0, 6);
  const pricedRecent = [...g.history].filter(h => pricePerUnit(h) != null).sort((a, b) => (a.purchasedAt < b.purchasedAt ? 1 : -1)).slice(0, 8);

  return (
    <div>
      <h3 style={{ margin: "0 0 10px", fontSize: 18 }}>חיסכון</h3>

      <div style={{ ...cardStyle, padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>תקציב חודשי למשק הבית (₪)</div>
        <input className="hq-field" defaultValue={g.monthlyBudget ?? ""} key={String(g.monthlyBudget)}
          onBlur={e => setGrocery(prev => ({ ...prev, monthlyBudget: toN(e.target.value) || null }))}
          style={{ ...inputStyle, width: "100%", maxWidth: 200, border: `1px solid ${LINE}`, borderRadius: 2, padding: "8px 10px" }} />
      </div>

      {alerts.map(a => (
        <div key={a.id} style={{ border: `1px solid ${ALERT_COLOR[a.level]}`, background: "#fff", borderRadius: 8, padding: "10px 14px", marginBottom: 8, fontSize: 13, color: INK, overflowWrap: "anywhere" }}>
          {a.message}
        </div>
      ))}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <Metric label="תקציב חודשי" value={bva.budget != null ? ils(bva.budget) : "לא הוגדר"} />
        <Metric label="הוצאה בפועל החודש" value={bva.spend.hasData ? ils(bva.spend.total) : INSUFFICIENT_DATA} color={bva.over ? RUST : GREEN} />
        <Metric label="מגמה מול ממוצע היסטורי" value={trend.available ? `${trend.deltaPercent > 0 ? "+" : ""}${trend.deltaPercent}%` : INSUFFICIENT_DATA}
          sub={trend.available ? `ממוצע: ${ils(trend.baselineAvg)}` : "נדרשים לפחות 2 חודשים מלאים של נתונים"}
          color={trend.available && trend.deltaPercent > 0 ? RUST : GREEN} />
      </div>

      <Sec title="מוצרים חוזרים" />
      <div style={cardStyle}>
        {repProducts.length === 0 && <div style={{ padding: "4px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — עדיין אין מוצר שנרכש ביותר מחודש אחד.</div>}
        {repProducts.map(r => (
          <div key={r.key} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{r.name}</span><span style={{ color: MUTED, flexShrink: 0 }}>{r.count} חודשים</span>
          </div>
        ))}
      </div>

      <Sec title="קטגוריות חוזרות" />
      <div style={cardStyle}>
        {repCats.length === 0 && <div style={{ padding: "4px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA}</div>}
        {repCats.map(r => (
          <div key={r.category} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span>{r.category}</span><span style={{ color: MUTED, flexShrink: 0 }}>{r.count} חודשים</span>
          </div>
        ))}
      </div>

      <Sec title="מחיר ליחידה (רכישות אחרונות עם מחיר וכמות תקינים)" />
      <div style={cardStyle}>
        {pricedRecent.length === 0 && <div style={{ padding: "4px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — הזינו מחיר וכמות תקינים בהיסטוריית הרכישות.</div>}
        {pricedRecent.map(h => (
          <div key={h.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{h.name}</span><span style={{ color: MUTED, flexShrink: 0 }}>{ils(pricePerUnit(h))} ל{h.unit || "יח׳"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** שורת פריט אד-הוק בטופס הקבלה: דבר שלא היה ברשימה (קבלות אמיתיות כוללות תמיד גם כאלה).
    row.promo (אם קיים - תמיד מגיע מסריקת AI, לא שדה שמוזן ידנית) מוצג כטקסט בלבד. */
/** linkOptions: [{id,label}] - פריטים פעילים + רכישות "ממתינות למחיר" (אותו מאגר ש-findReceiptMatch
    מחפש בו בסריקה) - כדי לקשר ידנית שורה שהסריקה לא הצליחה לשייך לבד. */
function AdHocRow({ row, onChange, onRemove, linkOptions }) {
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) auto", gap: 6, alignItems: "center" }}>
        <input className="hq-field" placeholder="שם פריט" value={row.name} onChange={e => onChange({ ...row, name: e.target.value })} style={{ ...inputStyle, minWidth: 0 }} />
        <input className="hq-field" placeholder="מחיר ₪" value={row.price} onChange={e => onChange({ ...row, price: e.target.value })} style={{ ...inputStyle, minWidth: 0 }} />
        <input className="hq-field" placeholder="כמות" value={row.qty} onChange={e => onChange({ ...row, qty: e.target.value })} style={{ ...inputStyle, minWidth: 0 }} />
        <button type="button" aria-label="הסרת שורה" onClick={onRemove} style={{ border: "none", background: "transparent", color: MUTED, cursor: "pointer", width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><X size={15} /></button>
      </div>
      {!row.linkedId && (
        <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
          <input className="hq-field" placeholder="מותג (אופציונלי)" value={row.brand || ""} onChange={e => onChange({ ...row, brand: e.target.value })} style={{ ...inputStyle, minWidth: 0, flex: 1, fontSize: 12 }} />
          <input className="hq-field" placeholder="גודל/וריאנט (אופציונלי)" value={row.variant || ""} onChange={e => onChange({ ...row, variant: e.target.value })} style={{ ...inputStyle, minWidth: 0, flex: 1, fontSize: 12 }} />
        </div>
      )}
      {/* מבצע: תמיד ניתן לעריכה ידנית, לא רק כשהסריקה זיהתה - דווח שהזיהוי האוטומטי לא תמיד תופס מבצע אמיתי על הקבלה. */}
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
        <Tag size={12} color={AMBER} style={{ flexShrink: 0 }} />
        <input className="hq-field" placeholder="מבצע (אופציונלי, אם היה ולא זוהה אוטומטית)" value={row.promo || ""} onChange={e => onChange({ ...row, promo: e.target.value })} style={{ ...inputStyle, minWidth: 0, flex: 1, fontSize: 12 }} />
      </div>
      {/* שיוך ידני: דווח שהסריקה לא תמיד מזהה פריט שכן קיים ברשימה/כבר סומן כנרכש - אפשרות
          לקשר ידנית במקום להשאיר כפריט חדש עצמאי. */}
      {linkOptions.length > 0 && (
        <select value={row.linkedId || ""} onChange={e => onChange({ ...row, linkedId: e.target.value || null })}
          style={{ ...inputStyle, width: "100%", fontSize: 12, marginTop: 4 }}>
          <option value="">פריט חדש (לא קשור לרשימה)</option>
          {linkOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}

/** שורת קבלה ב"קבלות אחרונות", עם מחיקה (ואישור) - "התחלה מחדש" לקבלה שנרשמה לא נכון
    (למשל לפני PR #144, כש-התאמות שגויות נכנסו בשקט ללא אפשרות לתקן). מוחקת את כל שורות
    ההיסטוריה המקושרות לקבלה הזו, לא נוגעת בשום רכישה אחרת. */
function ReceiptRow({ receipt, lines, total, onRemove }) {
  const [confirmDel, setConfirmDel] = useState(false);
  return (
    <div style={{ padding: "8px 0", borderBottom: `1px solid ${LINE}`, display: "grid", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, alignItems: "center" }}>
        <span><b>{receipt.store}</b> · {new Date(receipt.date).toLocaleDateString("he-IL")} · {lines.length} פריטים</span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <span style={{ color: MUTED }}>{total > 0 ? ils(total) : ""}</span>
          {!confirmDel ? (
            <button type="button" onClick={() => setConfirmDel(true)} aria-label={`מחיקת הקבלה מ${receipt.store}`} style={{ border: "none", background: "transparent", color: RUST, cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", width: 28, height: 28 }}><X size={15} /></button>
          ) : null}
        </span>
      </div>
      {imagesOf(receipt).length > 0 && <ImageStrip entry={receipt} size={56} />}
      {confirmDel && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: RUST }}>למחוק את הקבלה הזו לצמיתות (כולל {lines.length} שורות ברכישות)?</span>
          <button onClick={onRemove} style={{ fontSize: 12, color: BG, background: RUST, border: "none", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>מחק</button>
          <button onClick={() => setConfirmDel(false)} style={{ fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>ביטול</button>
        </div>
      )}
    </div>
  );
}

/** טופס "קבלה": שם חנות + תאריך, בחירה ממה שברשימה (עם מחיר לכל פריט) ושורות אד-הוק, ותמונה אופציונלית. */
function ReceiptForm({ g, setGrocery }) {
  const stores = knownStores(g);
  // רכישות "ממתינות למחיר" - אותו מאגר בדיוק ש-findReceiptMatch מחפש בו בסריקה (ראו
  // scanReceipt), וגם משמש לשיוך ידני של שורת אד-הוק שהסריקה לא הצליחה לשייך לבד.
  const unpricedHistory = g.history.filter(h => h.receiptId == null && h.price == null);
  const [store, setStore] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [prices, setPrices] = useState({}); // itemId -> price string, נוכח = נבחר
  const [scanPromos, setScanPromos] = useState({}); // itemId -> promo string, רק לפריטים שהותאמו מסריקת AI
  const [scanQtys, setScanQtys] = useState({}); // itemId -> כמות שזוהתה בסריקה (למשל 2 אם המוצר הופיע פעמיים/במבצע)
  // קבלה ישנה: דווח שסריקת קבלה ישנה "חיברה" בטעות פריטים שנרכשו בעבר לפריטים ברשימת
  // "צריך לקנות" הנוכחית (סימון אוטומטי כאילו נקנו עכשיו) - למשל אם אותו מוצר נוסף שוב
  // לרשימה מאז. כש-isOldReceipt מסומן, הסריקה לא מנסה להתאים לרשימה הפעילה בכלל - הכל
  // נכנס כשורות אד-הוק (נוספות ישירות להיסטוריה, בלי לגעת ב-items).
  const [isOldReceipt, setIsOldReceipt] = useState(false);
  // התאמות שהסריקה מצאה אבל עדיין לא אושרו: דווח שהתאמה מטושטשת ("פיצה" ברשימה מול "חטיפי
  // פיצה גבינה" בקבלה - מוצר שונה לגמרי שרק חולק מילה) מולאה בשקט בלי שהמשתמש/ת שמו לב.
  // עכשיו שום התאמה (גם לא מדויקת-לגמרי) לא ממלאת מחיר לבד - היא מוצגת כהצעה לאישור, ורק
  // לחיצה מפורשת "כן, אותו מוצר" מחילה אותה (ראו applyMatch/confirmPending/rejectPending).
  const [pendingMatches, setPendingMatches] = useState([]);
  // אישורי התאמה שכבר הוחלו - לפידבק רואים (בעיקר כש-suggested הוא רכישה שכבר הוצאה
  // מ-g.items ואז אין לה שום ייצוג חזותי אחר בטופס הזה, בניגוד לפריט פעיל שמופיע ב"מתוך
  // הרשימה" עם צ'קבוקס מסומן). לא נשמר ב-state הכללי - רק תצוגת "מה קרה" לסשן הזה.
  const [resolvedMatches, setResolvedMatches] = useState([]);
  const [adHoc, setAdHoc] = useState([]);
  const [images, setImages] = useState([]);
  const [error, setError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const tracker = useImageTracker([]);
  // סריקת קבלה עם AI (Gemini, אותו מפתח שכבר משמש את JARVIS - אין הגדרה חדשה נדרשת):
  // ממלאת אוטומטית את אותם prices/adHoc שהמשתמש/ת היו ממלאים ידנית - לא שומרת כלום
  // בעצמה. "אישור לפני שמירה" מתקבל בחינם כי זו בדיוק הטופס הקיים, עם שדות שאפשר לערוך/
  // למחוק לפני לחיצה על "שמירת קבלה" הרגילה.
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [scanInfo, setScanInfo] = useState(""); // משוב הצלחה - בלי זה סריקה שמצאה פריטים הייתה "שקטה" לגמרי (באג שדווח: "לא עובד, אין הודעת שגיאה" - בפועל כן עבד, רק בלי משוב)
  const scanInputRef = useRef(null);

  const toggleItem = id => {
    const wasSelected = id in prices;
    setPrices(prev => { const next = { ...prev }; if (wasSelected) delete next[id]; else next[id] = ""; return next; });
    setScanQtys(prev => {
      const next = { ...prev };
      if (wasSelected) delete next[id];
      else if (next[id] == null) next[id] = 1;
      return next;
    });
  };
  const reset = () => { tracker.settle(images, false); tracker.reset([]); setStore(""); setPrices({}); setScanPromos({}); setScanQtys({}); setIsOldReceipt(false); setPendingMatches([]); setResolvedMatches([]); setAdHoc([]); setImages([]); setSavedMsg(""); setScanError(""); setScanInfo(""); };

  // מחיל פריט שנסרק (מהקבלה) על פריט קיים ברשימה - מצטבר (לא דורס) כדי שאם כמה שורות
  // סרוקות שונות מאשרות לאותו פריט ברשימה, המחיר/כמות שלהן מצטברים יחד, לא מוחלפים.
  const applyScannedToItem = (itemId, scanned) => {
    setPrices(prev => ({ ...prev, [itemId]: String(round2((toN(prev[itemId]) || 0) + scanned.price)) }));
    setScanQtys(prev => ({ ...prev, [itemId]: (toN(prev[itemId]) || 0) + (scanned.qty || 1) }));
    if (scanned.promo) setScanPromos(prev => ({ ...prev, [itemId]: prev[itemId] ? `${prev[itemId]}; ${scanned.promo}` : scanned.promo }));
  };
  const confirmPendingMatch = p => {
    applyScannedToItem(p.suggested.id, p.scanned);
    setResolvedMatches(prev => [...prev, p]);
    setPendingMatches(prev => prev.filter(x => x.id !== p.id));
  };
  const rejectPendingMatch = p => {
    // "לא אותו מוצר" - הפריט הסרוק הוא בכל זאת פריט אמיתי מהקבלה, רק לא זה שברשימה - נכנס
    // כשורה חדשה (אד-הוק), בדיוק כמו פריט שמעולם לא היה לו מועמד התאמה. אותו דה-דופ לפי שם.
    setAdHoc(prev => {
      const key = p.scanned.name.trim().toLowerCase();
      if (prev.some(r => r.name.trim().toLowerCase() === key)) return prev;
      return [...prev, { name: p.scanned.name, price: String(p.scanned.price), qty: p.scanned.qty != null ? String(p.scanned.qty) : "1", promo: p.scanned.promo || null }];
    });
    setPendingMatches(prev => prev.filter(x => x.id !== p.id));
  };

  const scanReceipt = async file => {
    setScanning(true); setScanError(""); setScanInfo(""); setError(""); setSavedMsg("");
    try {
      const imageBase64 = await compressReceiptImage(file);
      const response = await apiFetch("/api/household/receipt-scan", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ imageBase64, mimeType: "image/jpeg" }),
      });
      const value = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(apiErrorMessage(response.status, value.error, "סריקת הקבלה נכשלה."));
      if (value.store && !store.trim()) setStore(value.store);
      if (value.date) setDate(value.date);
      const items = Array.isArray(value.items) ? value.items : [];
      if (!items.length) { setScanError("לא זוהו פריטים ברורים בתמונה. אפשר למלא ידנית למטה."); return; }
      // חישוב טהור לפני שקוראים ל-setState (לא בתוך updater) - גרסה קודמת ניסתה לצבור
      // unmatched כתופעת-לוואי מתוך updater וזה לא היה אמין. g.items הוא מקור האמת ל"קיים
      // ברשימה", לא prices הקודם - אין תלות במצב הקודם כאן, אז אין צורך ב-updater בכלל.
      // findReceiptMatch (לא findActiveDuplicate המדויק) - כדי ש"רוטב סויה" ברשימה יתאים
      // ל"רוטב סויה יאמסה" בקבלה (שם עם מותג), ראו ההסבר ב-grocery-model.js. קבלה ישנה:
      // לא מתאימים בכלל לרשימה הפעילה (ראו הסבר ליד isOldReceipt).
      // דווח: "פיצה" ברשימה הותאמה בשקט ל"חטיפי פיצה גבינה" בקבלה - מוצר שונה שרק חולק
      // מילה. שום התאמה (גם לא מדויקת-לגמרי) כבר לא ממלאת מחיר לבד - כל התאמה הופכת ל"ממתין
      // לאישור" (pending), ורק פריט בלי שום מועמד התאמה נכנס ישר כשורה חדשה (אד-הוק) - אין
      // מה "לאשר" שם, זה כבר ברור שזה פריט חדש.
      // מאגר ההתאמה הוא לא רק הרשימה הפעילה (g.items): דווח ש"פיצה" לא הותאמה כי הזרימה
      // האמיתית היא לסמן "נרכש" בזמן הקנייה (צ'קבוקס, בלי מחיר עדיין) ורק אחר כך לסרוק את
      // הקבלה - אז עד שסורקים, "פיצה" כבר לא ברשימה הפעילה, היא כבר ב-history בלי מחיר
      // (receiptId==null). מחפשים גם שם: רכישות "ממתינות למחיר" (unpricedHistory, מוגדר
      // למעלה) קודם - קרובות יותר בזמן/כוונה לקבלה הזו מאשר פריט עתידי ברשימה.
      const matchPool = [...unpricedHistory, ...g.items];
      const pending = [];
      const unmatchedItems = [];
      for (const item of items) {
        const match = !isOldReceipt ? findReceiptMatch(matchPool, item.name) : null;
        if (match) pending.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, scanned: item, suggested: match });
        else unmatchedItems.push(item);
      }
      if (pending.length) setPendingMatches(prev => [...prev, ...pending]);
      if (unmatchedItems.length) {
        // דה-דופ לפי שם (לא רגיש לאותיות/רווחים) מול מה שכבר ב-adHoc: אם המשתמש/ת מנסים
        // לסרוק שוב (למשל כי בפעם הקודמת לא היה משוב והם חשבו שזה לא עבד) - לא נוצרות שורות כפולות.
        setAdHoc(prev => {
          const existing = new Set(prev.map(r => r.name.trim().toLowerCase()));
          const toAdd = unmatchedItems.filter(item => !existing.has(item.name.trim().toLowerCase()));
          return [...prev, ...toAdd.map(item => ({ name: item.name, price: String(item.price), qty: item.qty != null ? String(item.qty) : "1", promo: item.promo || null }))];
        });
      }
      setScanInfo(isOldReceipt
        ? `זוהו ${items.length} פריטים, כולם נוספו כשורות חדשות למטה (קבלה ישנה - לא הותאם לרשימה הנוכחית). אפשר לבדוק ולערוך לפני השמירה.`
        : `זוהו ${items.length} פריטים: ${pending.length} ממתינים לאישור התאמה למעלה${unmatchedItems.length ? `, ${unmatchedItems.length} נוספו כשורות חדשות למטה` : ""}.`);
    } catch (e) {
      setScanError(e.message || "סריקת הקבלה נכשלה.");
    } finally {
      setScanning(false);
    }
  };

  const submit = () => {
    setError(""); setSavedMsg(""); setScanError(""); setScanInfo("");
    if (pendingMatches.length > 0) { setError(`יש ${pendingMatches.length} התאמות שממתינות לאישור למעלה - אשרו או סמנו כ"פריט נפרד" לפני השמירה.`); return; }
    // prices עשוי להכיל גם itemId של פריט פעיל (ברשימה) וגם id של רכישה שכבר סומנה "נרכש"
    // בלי מחיר (הותאמה דרך התאמה מאושרת מתוך unpricedHistory למעלה) - מפצלים לפי המקור
    // האמיתי (g.items מול g.history), כי logReceipt מטפל בכל אחד אחרת (מעבר vs עדכון מקומי).
    const activeIds = new Set(g.items.map(i => i.id));
    const historyIds = new Set(g.history.map(h => h.id));
    const listItems = [];
    const historyUpdates = [];
    for (const [id, p] of Object.entries(prices)) {
      const entry = { id, price: toN(p) || null, promo: scanPromos[id] || null, qty: toN(scanQtys[id]) || null };
      if (activeIds.has(id)) listItems.push(entry);
      else if (historyIds.has(id)) historyUpdates.push(entry);
      // אחרת: הפריט נמחק/שונה בינתיים - מתעלמים בשקט, לא קורס.
    }
    // שורות אד-הוק: אם שויכו ידנית (row.linkedId, ראו AdHocRow) לפריט קיים/רכישה ממתינה -
    // מתנהגות בדיוק כמו התאמה שאושרה (listItems/historyUpdates), לא כפריט חדש עצמאי.
    const adHocItems = [];
    for (const r of adHoc) {
      const entry = { price: toN(r.price) || null, qty: toN(r.qty) || null, promo: r.promo || null };
      if (r.linkedId && activeIds.has(r.linkedId)) listItems.push({ id: r.linkedId, ...entry });
      else if (r.linkedId && historyIds.has(r.linkedId)) historyUpdates.push({ id: r.linkedId, ...entry });
      else if (r.name.trim()) adHocItems.push({ name: r.name, brand: r.brand || "", variant: r.variant || "", ...entry });
    }
    if (!store.trim()) { setError("בחרו או הזינו שם חנות."); return; }
    if (listItems.length === 0 && adHocItems.length === 0 && historyUpdates.length === 0) { setError("בחרו לפחות פריט אחד מהרשימה, או הוסיפו שורה ידנית."); return; }
    const { state: next, receiptId } = logReceipt(g, { store, date, listItems, adHocItems, historyUpdates });
    if (!receiptId) { setError("לא הצלחנו לרשום את הקבלה — בדקו את הפרטים."); return; }
    const withImages = images.length ? updateReceiptImages(next, receiptId, images) : next;
    tracker.settle(images, true);
    setGrocery(withImages);
    tracker.reset([]); setStore(""); setPrices({}); setScanPromos({}); setScanQtys({}); setIsOldReceipt(false); setPendingMatches([]); setResolvedMatches([]); setAdHoc([]); setImages([]);
    setSavedMsg("הקבלה נשמרה, ועברה להיסטוריית הרכישות.");
  };

  const activeItems = g.items;
  // לשיוך ידני של שורת אד-הוק שהסריקה לא הצליחה לשייך לבד ("אין לי אופציה לשייך את המוצרים
  // שהוא לא זיהה") - אותם מועמדים בדיוק כמו matchPool בסריקה (unpricedHistory למעלה + g.items).
  const linkOptions = [
    ...unpricedHistory.map(h => ({ id: h.id, label: `${h.name} (כבר סומן כנרכש)`, sortName: h.name })),
    ...g.items.map(i => ({ id: i.id, label: i.name, sortName: i.name })),
  ].sort((a, b) => a.sortName.localeCompare(b.sortName, "he"));

  return (
    <div>
      <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>רישום קבלה</h3>
      <p style={{ fontSize: 13, color: MUTED, margin: "0 0 14px" }}>אחרי קנייה: מי החנות, מתי, ומה נקנה בפועל (מהרשימה ו/או דברים שלא תוכננו) — כדי לדעת איפה כדאי לקנות.</p>

      <div style={{ ...cardStyle, padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 12, color: MUTED, marginBottom: 8 }}>סריקת קבלה עם AI (ניסיוני) — כל התאמה לרשימה דורשת אישור שלכם (למטה), ופריטים חדשים נוספים ישירות; תמיד אפשר לערוך או למחוק לפני שמירה.</div>
        <input ref={scanInputRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }}
          onChange={e => { const file = e.target.files?.[0]; if (file) scanReceipt(file); e.target.value = ""; }} />
        <button type="button" disabled={scanning} onClick={() => scanInputRef.current?.click()}
          style={{ fontSize: 13, border: `1px solid ${LINE}`, background: "transparent", color: INK, borderRadius: 2, padding: "9px 14px", cursor: scanning ? "not-allowed" : "pointer", opacity: scanning ? 0.6 : 1, fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 6 }}>
          <ScanLine size={15} /> {scanning ? "סורק קבלה…" : "סריקת קבלה עם AI"}
        </button>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: MUTED, marginTop: 8, cursor: "pointer" }}>
          <input type="checkbox" checked={isOldReceipt} onChange={e => setIsOldReceipt(e.target.checked)} />
          קבלה ישנה — אל תתאימו אוטומטית לרשימת הקניות הנוכחית (כל הפריטים ייכנסו כשורות חדשות למטה)
        </label>
        {scanError && <p role="alert" style={{ color: RUST, fontSize: 12, margin: "8px 0 0" }}>{scanError}</p>}
        {scanInfo && <p role="status" style={{ color: GREEN, fontSize: 12, margin: "8px 0 0" }}>{scanInfo}</p>}
      </div>

      {pendingMatches.length > 0 && (
        <div style={{ ...cardStyle, padding: 14, marginBottom: 14, borderColor: AMBER }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>לאשר התאמה ({pendingMatches.length})</div>
          <p style={{ fontSize: 12, color: MUTED, margin: "0 0 10px" }}>הסריקה מצאה דמיון בין מה שבקבלה למה שברשימה, אבל זה לא תמיד אותו מוצר באמת - למשל "פיצה" ברשימה מול "חטיפי פיצה גבינה" בקבלה. אשרו רק אם זה באמת אותו דבר.</p>
          {pendingMatches.map(p => {
            const fromList = g.items.some(i => i.id === p.suggested.id);
            const mismatch = identityMismatchWarning(p.suggested, p.scanned.name);
            return (
              <div key={p.id} style={{ borderBottom: `1px solid ${LINE}`, padding: "8px 0" }}>
                <div style={{ fontSize: 13, overflowWrap: "anywhere" }}>
                  בקבלה: <strong>{p.scanned.name}</strong> ({ils(p.scanned.price)}) — זה <strong>{productDisplayName(p.suggested)}</strong> {fromList ? "מהרשימה" : "שכבר סומן כנרכש"}?
                </div>
                {mismatch && (
                  <div style={{ fontSize: 12, color: RUST, marginTop: 4, lineHeight: 1.5 }}>
                    ⚠ הפריט ברשימה מוגדר כ-{[p.suggested.brand, p.suggested.variant].filter(Boolean).join(" · ")}, אבל השם שנסרק מהקבלה לא מזכיר זאת - ייתכן שזה מותג/גודל אחר. בדקו לפני אישור.
                  </div>
                )}
                {/* מבצע: ניתן לעריכה ידנית גם כאן, לפני האישור - אם הסריקה לא זיהתה מבצע על הפריט הזה. */}
                <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 6 }}>
                  <Tag size={12} color={AMBER} style={{ flexShrink: 0 }} />
                  <input className="hq-field" placeholder="מבצע (אופציונלי, אם היה ולא זוהה אוטומטית)" value={p.scanned.promo || ""}
                    onChange={e => setPendingMatches(prev => prev.map(x => x.id === p.id ? { ...x, scanned: { ...x.scanned, promo: e.target.value } } : x))}
                    style={{ ...inputStyle, minWidth: 0, flex: 1, fontSize: 12 }} />
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                  <button type="button" onClick={() => confirmPendingMatch(p)} style={{ fontSize: 12, color: BG, background: GREEN, border: "none", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>כן, אותו מוצר</button>
                  <button type="button" onClick={() => rejectPendingMatch(p)} style={{ fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>לא, פריט נפרד</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {resolvedMatches.length > 0 && (
        <div style={{ ...cardStyle, padding: 14, marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4, color: GREEN }}>אושרו ({resolvedMatches.length})</div>
          {resolvedMatches.map(p => (
            <div key={p.id} style={{ fontSize: 13, padding: "4px 0", overflowWrap: "anywhere" }}>
              ✓ {p.scanned.name} ({ils(p.scanned.price)}) → {productDisplayName(p.suggested)}
            </div>
          ))}
        </div>
      )}

      <div style={{ ...cardStyle, padding: 14, marginBottom: 14, display: "grid", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8 }}>
          <div>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>חנות</div>
            <input className="hq-field" list="household-known-stores" placeholder="למשל שופרסל, רמי לוי…" value={store} onChange={e => setStore(e.target.value)} style={{ ...inputStyle, width: "100%" }} />
            <datalist id="household-known-stores">{stores.map(s => <option key={s} value={s} />)}</datalist>
          </div>
          <div>
            <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>תאריך</div>
            <input type="date" className="hq-field" value={date} onChange={e => setDate(e.target.value)} style={{ ...inputStyle, width: "100%" }} />
          </div>
        </div>

        <div>
          <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>מתוך הרשימה שצריך לקנות ({activeItems.length})</div>
          {activeItems.length === 0 ? (
            <div style={{ fontSize: 13, color: MUTED }}>אין כרגע פריטים פעילים ברשימה — אפשר עדיין להוסיף שורות ידניות למטה.</div>
          ) : (
            <div style={{ display: "grid", gap: 6 }}>
              {activeItems.map(item => {
                const checked = item.id in prices;
                return (
                  <div key={item.id} style={{ display: "grid", gap: 4, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0, fontSize: 13, cursor: "pointer" }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleItem(item.id)} />
                        <span style={{ overflowWrap: "anywhere" }}>{item.name}{item.qty != null && ` (${item.qty})`}</span>
                      </label>
                      {checked && (
                        <>
                          <input className="hq-field" placeholder="מחיר ₪" value={prices[item.id]} onChange={e => setPrices(prev => ({ ...prev, [item.id]: e.target.value }))} style={{ ...inputStyle, width: 90, flexShrink: 0 }} />
                          <input className="hq-field" placeholder="כמות" value={scanQtys[item.id] ?? 1} onChange={e => setScanQtys(prev => ({ ...prev, [item.id]: e.target.value }))} style={{ ...inputStyle, width: 64, flexShrink: 0 }} />
                        </>
                      )}
                    </div>
                    {/* מבצע: תמיד ניתן לעריכה ידנית, לא רק כשהסריקה זיהתה - הזיהוי האוטומטי לא תמיד תופס מבצע אמיתי על הקבלה. */}
                    {checked && (
                      <div style={{ display: "flex", alignItems: "center", gap: 4, paddingRight: 26 }}>
                        <Tag size={12} color={AMBER} style={{ flexShrink: 0 }} />
                        <input className="hq-field" placeholder="מבצע (אופציונלי, אם היה ולא זוהה אוטומטית)" value={scanPromos[item.id] || ""} onChange={e => setScanPromos(prev => ({ ...prev, [item.id]: e.target.value }))} style={{ ...inputStyle, minWidth: 0, flex: 1, fontSize: 12 }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>שורות נוספות (דברים שלא היו ברשימה)</div>
          <div style={{ display: "grid", gap: 6 }}>
            {adHoc.map((row, i) => (
              <AdHocRow key={i} row={row} linkOptions={linkOptions} onChange={r => setAdHoc(rows => rows.map((x, idx) => (idx === i ? r : x)))} onRemove={() => setAdHoc(rows => rows.filter((_, idx) => idx !== i))} />
            ))}
          </div>
          <button type="button" onClick={() => setAdHoc(rows => [...rows, { name: "", price: "", qty: "1", promo: null, linkedId: null }])}
            style={{ marginTop: 8, fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Plus size={13} /> הוספת שורה
          </button>
        </div>

        <ImageAttachments images={images} onChange={setImages} tracker={tracker} label="תמונת קבלה" />

        {error && <p role="alert" style={{ color: RUST, fontSize: 13, margin: 0 }}>{error}</p>}
        {savedMsg && <p role="status" style={{ color: GREEN, fontSize: 13, margin: 0 }}>{savedMsg}</p>}

        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={submit} style={{ flex: 1, border: "none", background: INK, color: BG, borderRadius: 2, padding: "10px 0", cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Receipt size={15} /> שמירת קבלה
          </button>
          <button onClick={reset} style={{ border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "10px 14px", cursor: "pointer", fontFamily: "inherit" }}>איפוס</button>
        </div>
      </div>

      <Sec title="קבלות אחרונות" />
      <div style={cardStyle}>
        {g.receipts.length === 0 && <div style={{ padding: "10px 0", fontSize: 13, color: MUTED }}>עדיין לא נרשמה שום קבלה.</div>}
        {[...g.receipts].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10).map(r => {
          const lines = g.history.filter(h => h.receiptId === r.id);
          const total = lines.filter(h => h.price != null).reduce((s, h) => s + h.price, 0);
          return (
            <ReceiptRow key={r.id} receipt={r} lines={lines} total={total}
              onRemove={() => { purgeImages(r.images); setGrocery(prev => removeReceiptRecord(prev, r.id)); }} />
          );
        })}
      </div>
    </div>
  );
}

function ProductMergeTool({ g, setGrocery }) {
  const candidates = productMergeCandidates(g);
  const products = knownProducts(g);
  const [notice, setNotice] = useState("");
  const [sourceKey, setSourceKey] = useState("");
  const [targetKey, setTargetKey] = useState("");
  const merge = ({ source, target }) => {
    setGrocery(prev => mergeProductIdentity(prev, source, target));
    setNotice(`אוחד: ${productDisplayName(source)} תחת ${productDisplayName(target)}. כל הרכישות והמחירים נשמרו.`);
    setSourceKey("");
    setTargetKey("");
  };
  const mergeManually = () => {
    const source = products.find(product => productKey(product) === sourceKey);
    const target = products.find(product => productKey(product) === targetKey);
    if (!source || !target || sourceKey === targetKey) return;
    merge({ source, target });
  };
  if (products.length < 2) return null;
  return (
    <section className={css.mergeTool} aria-label="איחוד מוצרים דומים">
      <div className={css.mergeToolTitle}>
        <div><strong>איחוד מוצרים בהיסטוריה</strong><span>אפשר לאחד שמות שנכתבו אחרת. שום איחוד לא קורה אוטומטית.</span></div>
        {candidates.length > 0 && <span className={css.mergeCount}>{candidates.length}</span>}
      </div>
      {candidates.length > 0 && <div className={css.mergeCandidates}>
        {candidates.map(({ source, target }) => (
          <div className={css.mergeCandidate} key={`${source.name}-${target.name}-${source.brand}-${target.brand}`}>
            <div><span>{productDisplayName(source)}</span><b>←</b><span>{productDisplayName(target)}</span></div>
            <button type="button" onClick={() => merge({ source, target })}>לאחד</button>
          </div>
        ))}
      </div>}
      <div className={css.manualMerge}>
        <strong>לא מצאנו התאמה? אפשר לאחד ידנית</strong>
        <span>בחר את השם שצריך להיעלם, ואז את השם שיישאר.</span>
        <div className={css.manualMergeRow}>
          <select aria-label="המוצר לאיחוד" value={sourceKey} onChange={event => setSourceKey(event.target.value)}>
            <option value="">השם שצריך להיעלם</option>
            {products.map(product => <option key={productKey(product)} value={productKey(product)}>{productDisplayName(product)}</option>)}
          </select>
          <span>←</span>
          <select aria-label="המוצר הקנוני" value={targetKey} onChange={event => setTargetKey(event.target.value)}>
            <option value="">השם שיישאר</option>
            {products.map(product => <option key={productKey(product)} value={productKey(product)}>{productDisplayName(product)}</option>)}
          </select>
          <button type="button" disabled={!sourceKey || !targetKey || sourceKey === targetKey} onClick={mergeManually}>איחוד ידני</button>
        </div>
      </div>
      <p>האיחוד לא מוחק שום קנייה או קבלה — הוא רק מחבר את היסטוריית המחיר תחת שם אחד.</p>
      {notice && <div role="status" className={css.mergeNotice}>{notice}</div>}
    </section>
  );
}

function ByStore({ g, setGrocery }) {
  const month = nowMonth();
  const monthly = monthlyProductBreakdown(g.history, month);
  const totals = storeTotals(g.history);
  const products = mostPurchasedProducts(g.history);
  const cats = mostPurchasedCategories(g.history);
  const cheapest = cheapestStoreSeen(g.history);
  const cheapestByKey = new Map(cheapest.map(c => [c.key, c]));

  return (
    <div>
      <h3 style={{ margin: "0 0 10px", fontSize: 18 }}>היסטוריית הזמנות</h3>
      <p style={{ fontSize: 13, color: MUTED, margin: "0 0 14px" }}>מה קניתם החודש, כמה פעמים, וכמה זה עלה — ואיפה הכי כדאי לקנות כל מוצר, לפי מה שתועד בפועל.</p>

      <MonthlyAverages history={g.history} />

      <ProductMergeTool g={g} setGrocery={setGrocery} />

      <Sec title={`החודש (${month})`} />
      <div style={cardStyle}>
        {monthly.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — עדיין אין רכישות מתועדות החודש.</div>}
        {monthly.map(p => {
          const cheapestForProduct = cheapestByKey.get(p.key);
          return (
            <div key={p.key} style={{ padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{p.name}{p.generic && <span style={{ color: MUTED }}> (כללי)</span>}</span>
                <span style={{ color: MUTED, flexShrink: 0 }}>{p.count} פעמים{p.pricedCount > 0 ? ` · ${ils(p.total)}` : ""}</span>
              </div>
              {cheapestForProduct && (
                <div style={{ color: GREEN, fontSize: 12, marginTop: 2 }}>
                  הכי זול שראינו: {cheapestForProduct.cheapestStore} ({ils(cheapestForProduct.cheapestPrice)})
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: 14, fontWeight: 600, margin: "22px 0 4px", paddingTop: 10, borderTop: `1px solid ${LINE}` }}>לאורך זמן (כל ההיסטוריה)</div>
      <Sec title="סך הוצאה לפי חנות" />
      <div style={cardStyle}>
        {totals.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — עדיין אין רכישות עם חנות ומחיר.</div>}
        {totals.map(t => (
          <div key={t.store} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{t.store}</span>
            <span style={{ color: MUTED, flexShrink: 0 }}>{ils(t.total)} · {t.count} פריטים · ממוצע {ils(t.avgItemPrice)}</span>
          </div>
        ))}
      </div>

      <Sec title="הכי נקנה (לפי תדירות)" />
      <div style={cardStyle}>
        {products.byFrequency.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA}</div>}
        {products.byFrequency.slice(0, 8).map(p => (
          <div key={p.key} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{p.name}</span><span style={{ color: MUTED, flexShrink: 0 }}>{p.count} פעמים</span>
          </div>
        ))}
      </div>

      <Sec title="הכי הרבה כסף (לפי סך הוצאה)" />
      <div style={cardStyle}>
        {products.bySpend.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA} — עדיין אין רכישות עם מחיר תקין.</div>}
        {products.bySpend.slice(0, 8).map(p => (
          <div key={p.key} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{p.name}</span><span style={{ color: MUTED, flexShrink: 0 }}>{ils(p.total)}</span>
          </div>
        ))}
      </div>

      <Sec title="קטגוריות מובילות" />
      <div style={cardStyle}>
        {cats.byFrequency.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED }}>{INSUFFICIENT_DATA}</div>}
        {cats.byFrequency.slice(0, 6).map(c => (
          <div key={c.key} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13, gap: 8 }}>
            <span>{c.key}</span><span style={{ color: MUTED, flexShrink: 0 }}>{c.count} פעמים</span>
          </div>
        ))}
      </div>

      <Sec title="החנות הזולה ביותר שראינו (עובדתי, לא המלצה)" />
      <div style={cardStyle}>
        {cheapest.length === 0 && <div style={{ padding: "6px 0", fontSize: 13, color: MUTED, lineHeight: 1.6 }}>{INSUFFICIENT_DATA} — נדרש מחיר לאותו מוצר מ-2 חנויות שונות לפחות כדי להשוות.</div>}
        {cheapest.slice(0, 10).map(f => (
          <div key={f.key} style={{ padding: "6px 0", borderBottom: `1px solid ${LINE}`, fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{f.name}{f.generic && <span style={{ color: MUTED }}> (השוואה כללית - בלי מותג/גודל ספציפי)</span>}</span>
              <span style={{ color: GREEN, flexShrink: 0 }}>{f.cheapestStore} · {ils(f.cheapestPrice)}</span>
            </div>
            <div style={{ color: MUTED, fontSize: 12, marginTop: 2 }}>
              {f.stores.map(s => `${s.store} ${ils(s.minPrice)}`).join(" · ")}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** שורת שובר בודד: שם, סכום מקורי, סכום שנוצל (עריכה), יתרה מחושבת, וצ'קבוקס "נוצל במלואו"
    (מסמן יתרה כ-0 בתצוגה בלי למחוק את השובר או לשנות usedAmount). */
function VoucherRow({ voucher, onUpdate, onRemove }) {
  const [used, setUsed] = useState(String(voucher.usedAmount ?? 0));
  const [expiry, setExpiry] = useState(voucher.expiry ?? "");
  const [cvv, setCvv] = useState(voucher.cvv ?? "");
  const [showCvv, setShowCvv] = useState(false); // קוד אבטחה מוסתר כברירת מחדל - לא פרטי תשלום אמיתיים, אבל עדיין לא משהו שרוצים גלוי על המסך בלי כוונה
  const [confirmDel, setConfirmDel] = useState(false);
  const remaining = remainingAmount(voucher);
  return (
    <div style={{ borderBottom: `1px solid ${LINE}`, padding: "10px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 15, overflowWrap: "anywhere", textDecoration: voucher.fullyUsed ? "line-through" : "none", opacity: voucher.fullyUsed ? 0.55 : 1 }}>
            {voucher.name}
          </div>
          <div style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>
            סכום מקורי {ils(voucher.originalAmount)}
            {voucher.usedAmount > 0 ? ` · נוצל ${ils(voucher.usedAmount)}` : ""}
            {voucher.expiry ? ` · תוקף ${voucher.expiry}` : ""}
          </div>
        </div>
        <Pill color={remaining > 0 ? GREEN : voucher.fullyUsed ? MUTED : RUST}>יתרה {ils(remaining)}</Pill>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>סכום שנוצל (₪)</div>
          <input className="hq-field" value={used} onChange={e => setUsed(e.target.value)}
            onBlur={() => onUpdate({ usedAmount: toN(used) })}
            disabled={voucher.fullyUsed} style={{ ...inputStyle, width: 100 }} />
        </div>
        <div>
          <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>תוקף</div>
          <input className="hq-field" placeholder="למשל 12/27" value={expiry} onChange={e => setExpiry(e.target.value)}
            onBlur={() => onUpdate({ expiry })} style={{ ...inputStyle, width: 90 }} />
        </div>
        <div>
          <div style={{ fontSize: 11, color: MUTED, marginBottom: 3 }}>קוד אבטחה (CVV)</div>
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <input className="hq-field" type={showCvv ? "text" : "password"} placeholder="‎—" value={cvv} onChange={e => setCvv(e.target.value)}
              onBlur={() => onUpdate({ cvv })} style={{ ...inputStyle, width: 90, paddingLeft: 28 }} />
            <button type="button" aria-label={showCvv ? "הסתרת קוד" : "הצגת קוד"} onClick={() => setShowCvv(s => !s)}
              style={{ position: "absolute", left: 4, border: "none", background: "transparent", color: MUTED, cursor: "pointer", width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {showCvv ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer", paddingBottom: 8 }}>
          <input type="checkbox" checked={voucher.fullyUsed} onChange={e => onUpdate({ fullyUsed: e.target.checked })} />
          נוצל במלואו
        </label>
        <div style={{ flex: 1 }} />
        {!confirmDel ? (
          <button onClick={() => setConfirmDel(true)} style={{ fontSize: 12, color: RUST, background: "none", border: "none", cursor: "pointer", padding: 0, fontFamily: "inherit" }}>מחק שובר</button>
        ) : (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: RUST }}>למחוק לצמיתות?</span>
            <button onClick={onRemove} style={{ fontSize: 12, color: BG, background: RUST, border: "none", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>מחק</button>
            <button onClick={() => setConfirmDel(false)} style={{ fontSize: 12, border: `1px solid ${LINE}`, background: "transparent", borderRadius: 2, padding: "6px 10px", cursor: "pointer", fontFamily: "inherit" }}>ביטול</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** לשונית "שוברים": שוברים/כרטיסי מתנה - סכום מקורי, סכום שנוצל, יתרה מחושבת אוטומטית,
    וסימון "נוצל במלואו" בלי מחיקה (למשל שארית קטנה שהחנות לא מחזירה כעודף). */
function Vouchers({ g, setGrocery }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [formError, setFormError] = useState("");

  const vouchers = sortVouchers(g.vouchers);
  const patch = fn => setGrocery(fn);

  const submit = () => {
    setFormError("");
    const original = toN(amount);
    if (!name.trim()) { setFormError("הזינו שם לשובר."); return; }
    if (!original || original <= 0) { setFormError("הזינו סכום מקורי תקין."); return; }
    patch(prev => addVoucher(prev, { name, originalAmount: original, expiry, cvv }));
    setName(""); setAmount(""); setExpiry(""); setCvv("");
  };

  return (
    <div>
      <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>שוברים</h3>
      <p style={{ fontSize: 13, color: MUTED, margin: "0 0 14px" }}>שוברים וכרטיסי מתנה - כמה נשאר בכל אחד, בלי לחשב ידנית.</p>

      {/* סה"כ יתרה בכל השוברים הפעילים (לא נוצלו במלואם) - totalRemaining כבר היה קיים
          ב-vouchers-model.js (לשימוש עתידי) ולא היה מחובר לשום תצוגה. דווח: Liron רוצה
          לראות את הסכום הכולל שיש לו כרגע, בלי לסכום ידנית שובר-שובר. */}
      {vouchers.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <Metric label="סה״כ יתרה בכל השוברים" value={ils(totalRemaining(vouchers))} color={GREEN} />
        </div>
      )}

      <div style={{ ...cardStyle, padding: 14, marginBottom: 14, display: "grid", gap: 8 }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr)", gap: 8 }}>
          <input className="hq-field" placeholder="שם השובר (למשל: שובר BUYME 200)" value={name} onChange={e => setName(e.target.value)} style={inputStyle} />
          <input className="hq-field" placeholder="סכום מקורי ₪" value={amount} onChange={e => setAmount(e.target.value)} style={inputStyle} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8 }}>
          <input className="hq-field" placeholder="תוקף (אופציונלי, למשל 12/27)" value={expiry} onChange={e => setExpiry(e.target.value)} style={inputStyle} />
          <input className="hq-field" placeholder="קוד אבטחה / CVV (אופציונלי)" value={cvv} onChange={e => setCvv(e.target.value)} style={inputStyle} />
        </div>
        {formError && <p role="alert" style={{ color: RUST, fontSize: 12, margin: 0 }}>{formError}</p>}
        <button onClick={submit} style={{ border: "none", background: INK, color: BG, borderRadius: 2, padding: "8px 0", cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Plus size={15} /> הוספת שובר
        </button>
      </div>

      <div style={cardStyle}>
        {vouchers.length === 0 && <div style={{ padding: 16, fontSize: 14, color: MUTED, lineHeight: 1.7 }}>אין עדיין שוברים. הוסיפו שובר למעלה.</div>}
        {vouchers.map(v => (
          <VoucherRow key={v.id} voucher={v}
            onUpdate={p => patch(prev => updateVoucher(prev, v.id, p))}
            onRemove={() => patch(prev => removeVoucher(prev, v.id))} />
        ))}
      </div>
    </div>
  );
}

// דווח (Liron): "אשתי מתלוננת שהיא רושמת פריטים ואני לא רואה אותם גם כשאני עושה רענון".
// useStore כבר מחשב sync/syncError (conflict/cloud-error/read-only וכו') - אבל עד כה שום
// מקום לא הציג אותם במשק בית (רק התנגשות אמיתית מוצגת, ב-AccessGate, כבאנר גלובלי). אם
// השמירה נכשלת מסיבה אחרת (שגיאת רשת/שרת חולפת, read-only) - זה היה קורה בלי שום סימן:
// הפריט נראה נוסף אצל מי שהוסיף (הוא כבר ב-state המקומי ובלוקל-סטורג' שלו/ה), אבל
// מעולם לא הגיע בפועל לענן - אז לעולם לא יופיע אצל מישהו אחר, ולא עוזר "לרענן".
const SYNC_LABEL = {
  "sync-error": "עוד לא נשמר בענן - השינוי שמור במכשיר הזה, וננסה שוב אוטומטית.",
  "conflict": "לא הצלחנו למזג עם עדכון של מישהו אחר - ננסה שוב אוטומטית.",
  "read-only": "אין לך הרשאת עריכה למשק הבית - רואים בלבד.",
};

// מיזוג שינויים של שני עורכים במקביל + בדיקת עדכון כל 20 שניות וכשחוזרים לאפליקציה (ראו merge.mjs).
const HOUSEHOLD_SYNC = { merge: mergeHousehold, refreshMs: 15000 };

export default function Household() {
  const { data: d, setData: setD, ready, reload, status, sync, syncError, retrySync, shared } = useStore(STORE_KEY, INIT, HOUSEHOLD_SYNC);
  const [sub, setSub] = useState("list"); // list | receipt | byStore | savings | vouchers | manage

  // תאימות אחורה: משלים שדות חסרים בנתונים ישנים בלי לדרוס שום דבר קיים.
  useEffect(() => {
    if (!d) return;
    const next = ensureHousehold(d);
    if (next !== d) setD(next);
  }, [d, setD]);

  // טעינה שנכשלה (רשת / אימות הרשאות) - לא "טוען…" לנצח, אלא הודעה וניסיון חוזר.
  if (status === "error" && !d) return <div role="alert" style={{ fontSize: 14, color: RUST, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>לא ניתן לטעון את הרשימה כרגע. בדקו חיבור ונסו שוב.<button onClick={reload} style={{ border: "none", background: "transparent", color: RUST, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit", fontSize: 14 }}>ניסיון חוזר</button></div>;
  if (!ready || !d) return <p style={{ fontSize: 14, color: MUTED }}>טוען…</p>;
  const g = ensureHousehold(d);
  const refreshing = status === "loading";
  const syncIssue = SYNC_LABEL[sync];

  return (
    <div className={css.householdShell} dir="rtl">
      <header className={css.householdHeader}><div><p>משק בית</p><h2>הסופר והקניות בבית</h2><span>רשימה משותפת, קבלות, מחירים ושוברים — במקום אחד.</span></div><div className={css.basketIcon}><ShoppingBasket size={25} /></div></header>
      {syncIssue && (
        <div role="alert" style={{ background: "#FEF3F2", border: `1px solid ${RUST}`, color: RUST, borderRadius: 2, padding: "8px 12px", marginBottom: 12, fontSize: 13, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 0 }}>{syncIssue}{syncError ? ` (${syncError})` : ""}</span>
          <button onClick={retrySync} style={{ border: "none", background: "transparent", color: RUST, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit", fontSize: 13, flexShrink: 0 }}>ניסיון חוזר</button>
        </div>
      )}
      <nav className={css.householdNav} aria-label="ניווט משק בית">
        <button onClick={() => setSub("list")} className={sub === "list" ? css.navActive : ""}><ShoppingBasket size={16} />רשימת קניות</button>
        <button onClick={() => setSub("receipt")} className={sub === "receipt" ? css.navActive : ""}><Receipt size={16} />קבלה</button>
        <button onClick={() => setSub("byStore")} className={sub === "byStore" ? css.navActive : ""}><Store size={16} />היסטוריה</button>
        <button onClick={() => setSub("savings")} className={sub === "savings" ? css.navActive : ""}>חיסכון</button>
        <button onClick={() => setSub("vouchers")} className={sub === "vouchers" ? css.navActive : ""}><Ticket size={16} />שוברים</button>
        <button onClick={() => setSub("manage")} className={sub === "manage" ? css.navActive : ""}><Settings size={16} />ניהול</button>
        {/* דווח: לירון באמצע קניות, ליאור מוסיפה פריט לרשימה המשותפת - לא רואה את זה בלי
            לרענן את הדף. useStore כבר חושף reload() (היה קיים, לא היה מחובר לאף כפתור) -
            טוען מחדש מה-ענן בלי לרפרש את כל האתר. */}
        <button onClick={reload} disabled={refreshing} aria-label="רענון הרשימה מהענן" title="רענון - לראות עדכונים ששותף/ה אחר/ת הוסיפ/ה"
          className={css.refreshButton} style={{ cursor: refreshing ? "not-allowed" : "pointer", opacity: refreshing ? 0.6 : 1 }}>
          <RefreshCw size={13} />{refreshing ? "מרענן…" : "רענון"}
        </button>
        {/* חיווי שמירה גלוי תמיד: כדי שאפשר יהיה לדעת שפריט באמת הגיע לענן ולא רק למכשיר. */}
        <span role="status" aria-live="polite" className={css.syncPill} data-state={sync}>{sync === "syncing" ? "שומר…" : sync === "synced" ? "נשמר ✓" : sync === "local" ? "שמור במכשיר" : ""}</span>
        {/* אבחון: אם במכשיר הזה הרשימה לא מנותבת למרחב המשותף, מה שנרשם כאן לא יגיע לאף אחד אחר. עדיף לראות את זה מאשר לנחש. */}
        {!shared && sync !== "local" && <span className={css.syncPill} data-state="personal">רשימה אישית (לא משותפת)</span>}
      </nav>
      {sub === "list" && <ShoppingList g={g} setGrocery={setD} />}
      {sub === "receipt" && <ReceiptForm g={g} setGrocery={setD} />}
      {sub === "byStore" && <ByStore g={g} setGrocery={setD} />}
      {sub === "savings" && <Savings g={g} setGrocery={setD} />}
      {sub === "vouchers" && <Vouchers g={g} setGrocery={setD} />}
      {sub === "manage" && <CategoryManager custom={g.customCategories || []} categories={categoriesOf(g)} onAdd={n => setD(prev => addCategory(prev, n))} onRemove={n => setD(prev => removeCategory(prev, n))} />}
    </div>
  );
}
