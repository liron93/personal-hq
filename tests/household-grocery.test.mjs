import assert from "node:assert/strict";
import test from "node:test";

const grocery = await import("../companies/household/grocery-model.js");
const model = await import("../companies/household/model.js");
const {
  can, canAccessStateKey, capabilitiesForTemplate, visibleSharedCompanies, canViewHq,
} = await import("../lib/authz/capabilities.js");

const HOUSEHOLD_KEY = "hq:household:v1";

const {
  CATEGORIES, FALLBACK_CATEGORY, PRIORITIES, DEFAULT_CATEGORY_DICT,
  createGroceryState, ensureGroceryState, detectCategory, isGenuineFallback, addCategoryKeyword,
  quickAddItem, addItem, updateItem, removeItem, markPurchased, updateHistoryEntry, findActiveDuplicate, findReceiptMatch, lastPromoForProduct,
  sortItems, groupByRoute, filterEntries,
  monthlySpend, monthlyProductBreakdown, nowMonth, budgetVsActual, budgetTrend, pricePerUnit, repeatProducts, repeatCategories,
  missingCategorizationItems, groceryAlerts, INSUFFICIENT_DATA,
  knownStores, logReceipt, updateReceiptImages, removeReceiptRecord, storeTotals, mostPurchasedProducts, mostPurchasedCategories, cheapestStoreSeen,
  productKey, productDisplayName, isGenericIdentity, productHistory, productPriceSummary, knownProducts, identityMismatchWarning, findSimilarProduct, productMergeCandidates, mergeProductIdentity,
} = grocery;

// ---------- זיהוי קטגוריה ----------
test("detectCategory: מזהה קטגוריה ממילת מפתח, נופל ל'אחר' כשאין התאמה", () => {
  assert.equal(detectCategory("עגבניות שרי"), "פירות וירקות");
  assert.equal(detectCategory("חלב 3%"), "קירור");
  assert.equal(detectCategory("אורז בסמטי"), "יבשים ומזווה");
  assert.equal(detectCategory("אקונומיקה"), "ניקיון");
  assert.equal(detectCategory("שמפו לתינוק"), "טיפוח"); // "שמפו" תופס לפני שמזהים "תינוק"
  assert.equal(detectCategory("חיתולים"), "תינוקות וחיות מחמד");
  assert.equal(detectCategory("משהו מוזר לגמרי"), FALLBACK_CATEGORY);
  assert.equal(detectCategory(""), FALLBACK_CATEGORY);
});

test("isGenuineFallback ו-addCategoryKeyword: המילון ניתן לעריכה", () => {
  assert.equal(isGenuineFallback("קינואה", DEFAULT_CATEGORY_DICT), true);
  const dict = addCategoryKeyword(DEFAULT_CATEGORY_DICT, "קינואה", "יבשים ומזווה");
  assert.equal(detectCategory("קינואה אורגנית", dict), "יבשים ומזווה");
  assert.equal(isGenuineFallback("קינואה אורגנית", dict), false);
  assert.deepEqual(addCategoryKeyword(DEFAULT_CATEGORY_DICT, "קינואה", "לא-קיים"), DEFAULT_CATEGORY_DICT);
  assert.deepEqual(addCategoryKeyword(DEFAULT_CATEGORY_DICT, "", "אחר"), DEFAULT_CATEGORY_DICT);
});

// ---------- הוספה מהירה / טופס מלא ----------
test("quickAddItem: שם בלבד, Enter, קטגוריה אוטומטית וברירות מחדל", () => {
  const s0 = createGroceryState();
  const s1 = quickAddItem(s0, "עגבניות");
  assert.equal(s1.items.length, 1);
  const item = s1.items[0];
  assert.equal(item.name, "עגבניות");
  assert.equal(item.category, "פירות וירקות");
  assert.equal(item.categoryAuto, true);
  assert.equal(item.priority, "רגיל");
  assert.equal(item.purchased, false);
  assert.equal(item.qty, null);
});

test("quickAddItem: שם ריק לא משנה כלום", () => {
  const s0 = createGroceryState();
  assert.equal(quickAddItem(s0, "   "), s0);
  assert.equal(quickAddItem(s0, ""), s0);
});

test("findActiveDuplicate: מתעלם מרישיות/רווחים, לא מוצא כלום כשאין התאמה או שם ריק", () => {
  const s0 = quickAddItem(createGroceryState(), "עגבניות");
  assert.equal(findActiveDuplicate(s0.items, "עגבניות").name, "עגבניות");
  assert.equal(findActiveDuplicate(s0.items, "  עגבניות  ").name, "עגבניות");
  assert.equal(findActiveDuplicate(s0.items, "מלפפון"), null);
  assert.equal(findActiveDuplicate(s0.items, ""), null);
  assert.equal(findActiveDuplicate([], "עגבניות"), null);
  assert.equal(findActiveDuplicate(null, "עגבניות"), null);
});

test("findReceiptMatch: מתאים שם מהרשימה לשם מפורט יותר מהקבלה (מותג) ולהפך, לא רגיש לכיוון ההכלה", () => {
  const s0 = quickAddItem(createGroceryState(), "רוטב סויה");
  // שם הקבלה מפורט יותר (כולל מותג) - כל המילים של "רוטב סויה" מופיעות אצלו.
  assert.equal(findReceiptMatch(s0.items, "רוטב סויה יאמסה").name, "רוטב סויה");
  // גם ההפך: הרשימה מפורטת יותר מהקבלה.
  const s1 = quickAddItem(createGroceryState(), "חלב 3% תנובה");
  assert.equal(findReceiptMatch(s1.items, "חלב 3%").name, "חלב 3% תנובה");
  // התאמה מדויקת עדיין עובדת (לא רק פאזי).
  assert.equal(findReceiptMatch(s0.items, "  רוטב סויה  ").name, "רוטב סויה");
});

test("findReceiptMatch: מוצרים שונים לגמרי לא מתאימים, שם ריק/רשימה ריקה לא קורסים", () => {
  const s0 = quickAddItem(createGroceryState(), "עגבניות");
  assert.equal(findReceiptMatch(s0.items, "מלפפון"), null);
  assert.equal(findReceiptMatch(s0.items, ""), null);
  assert.equal(findReceiptMatch([], "עגבניות"), null);
  assert.equal(findReceiptMatch(null, "עגבניות"), null);
});

test("findReceiptMatch: יחיד/רבים בעברית מוצעים כהתאמה בסריקת קבלה", () => {
  let state = quickAddItem(createGroceryState(), "מלפפונים");
  state = quickAddItem(state, "ביצה");
  state = quickAddItem(state, "עגבנייה שרי");
  assert.equal(findReceiptMatch(state.items, "מלפפון").name, "מלפפונים");
  assert.equal(findReceiptMatch(state.items, "ביצים").name, "ביצה");
  assert.equal(findReceiptMatch(state.items, "עגבניות שרי").name, "עגבנייה שרי");
  // זו התאמת קבלה בלבד, לא מיזוג שקט של מוצרים בהיסטוריה.
  assert.notEqual(productKey({ name: "מלפפון" }), productKey({ name: "מלפפונים" }));
});

test("addItem: טופס מלא עם קטגוריה ידנית מבטל את הדגל האוטומטי", () => {
  const s0 = createGroceryState();
  const s1 = addItem(s0, { name: "משהו", category: "ניקיון", qty: 2, unit: "יח׳", priority: "דחוף", note: "לבדוק מבצע" });
  const item = s1.items[0];
  assert.equal(item.category, "ניקיון");
  assert.equal(item.categoryAuto, false);
  assert.equal(item.qty, 2);
  assert.equal(item.priority, "דחוף");
  assert.equal(item.note, "לבדוק מבצע");
});

test("addItem: כמות לא תקינה (שלילית/לא מספר) נשמרת כ-null ולא מומצאת", () => {
  const s0 = createGroceryState();
  const s1 = addItem(s0, { name: "משהו", qty: -5 });
  assert.equal(s1.items[0].qty, null);
});

// ---------- עדכון / מחיקה ----------
test("updateItem: שינוי ידני של קטגוריה מכבה את categoryAuto", () => {
  const s1 = quickAddItem(createGroceryState(), "עגבניות");
  const id = s1.items[0].id;
  const s2 = updateItem(s1, id, { category: "אחר" });
  assert.equal(s2.items[0].category, "אחר");
  assert.equal(s2.items[0].categoryAuto, false);
});

test("removeItem: מוחק לצמיתות פריט פעיל, לא נוגע בהיסטוריה", () => {
  const s1 = quickAddItem(createGroceryState(), "עגבניות");
  const id = s1.items[0].id;
  const s2 = removeItem(s1, id);
  assert.equal(s2.items.length, 0);
  assert.equal(removeItem(s1, "לא-קיים"), s1);
});

// ---------- מעבר להיסטוריה ----------
test("markPurchased: מעביר פריט מ-items להיסטוריה, אף פעם לא נמחק", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const id = s1.items[0].id;
  const s2 = markPurchased(s1, id, { price: 6.9, purchasedAt: "2026-09-15T10:00:00.000Z" });
  assert.equal(s2.items.length, 0);
  assert.equal(s2.history.length, 1);
  assert.equal(s2.history[0].name, "חלב");
  assert.equal(s2.history[0].price, 6.9);
  assert.equal(s2.history[0].purchasedAt, "2026-09-15T10:00:00.000Z");
});

test("markPurchased: בלי מחיר — price נשאר null, לא 0 מומצא", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id);
  assert.equal(s2.history[0].price, null);
});

test("updateHistoryEntry: אפשר לתקן מחיר בדיעבד, ההיסטוריה לא נמחקת", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id);
  const s3 = updateHistoryEntry(s2, s2.history[0].id, { price: 7.5 });
  assert.equal(s3.history[0].price, 7.5);
  assert.equal(s3.history.length, 1);
});

test("updateHistoryEntry: אפשר לתקן את שם המוצר בדיעבד (מנורמל); שם ריק לא נשמר, השם הקודם נשאר", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב 3 אחוז");
  const s2 = markPurchased(s1, s1.items[0].id);
  const s3 = updateHistoryEntry(s2, s2.history[0].id, { name: "  חלב תנובה 3%  " });
  assert.equal(s3.history[0].name, "חלב תנובה 3%");
  const s4 = updateHistoryEntry(s3, s3.history[0].id, { name: "   " });
  assert.equal(s4.history[0].name, "חלב תנובה 3%"); // שם ריק - נשאר הקודם, לא נמחק
});

test("markPurchased: שדה promo אופציונלי, מנורמל (טרים), ריק/לא מצוין => null", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id, { price: 6, promo: "  2 ב-20  " });
  assert.equal(s2.history[0].promo, "2 ב-20");
  const s3 = quickAddItem(createGroceryState(), "לחם");
  const s4 = markPurchased(s3, s3.items[0].id); // בלי promo בכלל
  assert.equal(s4.history[0].promo, null);
});

test("updateHistoryEntry: אפשר לעדכן/לתקן מבצע בדיעבד, מנורמל בדיוק כמו ב-markPurchased", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id, { price: 6 });
  assert.equal(s2.history[0].promo, null);
  const s3 = updateHistoryEntry(s2, s2.history[0].id, { promo: "  מועדון -10%  " });
  assert.equal(s3.history[0].promo, "מועדון -10%");
  const s4 = updateHistoryEntry(s3, s3.history[0].id, { promo: "" });
  assert.equal(s4.history[0].promo, null);
});

test("lastPromoForProduct: המבצע האחרון (לפי תאריך) לאותו שם מוצר בדיוק, null כשאין בכלל", () => {
  let s = createGroceryState();
  s = quickAddItem(s, "קוטג");
  const id = s.items[0].id;
  s = markPurchased(s, id, { price: 8, purchasedAt: "2026-08-01T10:00:00.000Z", promo: "מבצע ישן" });
  s = quickAddItem(s, "קוטג");
  s = markPurchased(s, s.items[0].id, { price: 7, purchasedAt: "2026-09-01T10:00:00.000Z", promo: "2 ב-14" });
  const last = lastPromoForProduct(s.history, { name: "קוטג" });
  assert.equal(last.promo, "2 ב-14");
  assert.equal(last.purchasedAt, "2026-09-01T10:00:00.000Z");
  assert.equal(lastPromoForProduct(s.history, { name: "מוצר שלא קיים" }), null);
  assert.equal(lastPromoForProduct([], { name: "קוטג" }), null);
  assert.equal(lastPromoForProduct(s.history, { name: "" }), null);
});

test("lastPromoForProduct: גם בלי טקסט מבצע מפורש - כמה יחידות יחד במחיר כולל ידוע נחשב 'שווה הצגה'", () => {
  const s0 = quickAddItem(createGroceryState(), "חומוס");
  const { state: s } = logReceipt(s0, { store: "שופרסל", listItems: [{ id: s0.items[0].id, price: 22, qty: 2 }] });
  const last = lastPromoForProduct(s.history, { name: "חומוס" });
  assert.equal(last.promo, null);
  assert.equal(last.qty, 2);
  assert.equal(last.price, 22);
  // יחידה בודדת (qty=1 או לא ידוע) בלי promo - לא "שווה הצגה"
  const s1 = quickAddItem(createGroceryState(), "לחם");
  const s2 = markPurchased(s1, s1.items[0].id, { price: 8, purchasedAt: "2026-09-01T10:00:00.000Z" });
  assert.equal(lastPromoForProduct(s2.history, { name: "לחם" }), null);
});

// ---------- מיון / קיבוץ לפי מסלול ----------
test("groupByRoute: סדר הקבוצות תואם את מסלול הקנייה, קטגוריות ריקות לא מוצגות", () => {
  let s = createGroceryState();
  s = addItem(s, { name: "אקונומיקה", category: "ניקיון" });
  s = addItem(s, { name: "עגבניות", category: "פירות וירקות" });
  s = addItem(s, { name: "אורז", category: "יבשים ומזווה" });
  const groups = groupByRoute(s.items);
  assert.deepEqual(groups.map(g => g.category), ["פירות וירקות", "יבשים ומזווה", "ניקיון"]);
  assert.deepEqual(CATEGORIES, ["פירות וירקות", "יבשים ומזווה", "קירור", "ניקיון", "טיפוח", "תינוקות וחיות מחמד", "אחר"]);
});

test("sortItems: עדיפות דחוף > חשוב > רגיל, ואז אלפביתי", () => {
  let s = createGroceryState();
  s = addItem(s, { name: "ב", priority: "רגיל" });
  s = addItem(s, { name: "א", priority: "דחוף" });
  s = addItem(s, { name: "ג", priority: "חשוב" });
  const sorted = sortItems(s.items);
  assert.deepEqual(sorted.map(i => i.name), ["א", "ג", "ב"]);
});

test("filterEntries: need/purchased/all", () => {
  let s = quickAddItem(createGroceryState(), "חלב");
  s = quickAddItem(s, "עגבניות");
  s = markPurchased(s, s.items.find(i => i.name === "חלב").id, { price: 5 });
  assert.equal(filterEntries(s, "need").length, 1);
  assert.equal(filterEntries(s, "need")[0].purchased, false);
  assert.equal(filterEntries(s, "purchased").length, 1);
  assert.equal(filterEntries(s, "purchased")[0].purchased, true);
  assert.equal(filterEntries(s, "all").length, 2);
});

// ---------- תקציב / חיסכון ----------
test("monthlySpend: מחושב רק מרשומות עם מחיר תקין, hasData=false כשאין נתון לחודש", () => {
  const history = [
    { name: "חלב", price: 6, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "עגבניות", price: null, qty: 2, purchasedAt: "2026-08-05T00:00:00.000Z" },
  ];
  const aug = monthlySpend(history, "2026-08");
  assert.equal(aug.hasData, true);
  assert.equal(aug.total, 6);
  assert.equal(aug.itemCount, 2);
  assert.equal(aug.pricedCount, 1);
  const empty = monthlySpend(history, "2026-07");
  assert.equal(empty.hasData, false);
  assert.equal(empty.total, 0);
});

test("monthlyProductBreakdown: לכל מוצר - כמה פעמים נרכש החודש וכמה עלה, רק לחודש הנתון, ממוין מהגבוה בהוצאה", () => {
  const history = [
    { name: "חלב", price: 6, purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "חלב", price: 6.5, purchasedAt: "2026-08-15T00:00:00.000Z" },
    { name: "עגבניות", price: 10, purchasedAt: "2026-08-10T00:00:00.000Z" },
    { name: "חלב", price: 5.9, purchasedAt: "2026-07-01T00:00:00.000Z" }, // חודש אחר - לא נספר
  ];
  const aug = monthlyProductBreakdown(history, "2026-08");
  assert.equal(aug.length, 2);
  assert.equal(aug[0].name, "חלב"); // סך הוצאה 12.5 > 10 של עגבניות - ממוין מהגבוה
  assert.equal(aug.find(p => p.name === "חלב").count, 2);
  assert.equal(aug.find(p => p.name === "חלב").total, 12.5);
  assert.equal(aug.find(p => p.name === "חלב").pricedCount, 2);
  assert.equal(aug.find(p => p.name === "עגבניות").count, 1);
  assert.equal(aug.find(p => p.name === "עגבניות").total, 10);
});

test("monthlyProductBreakdown: ברירת מחדל לחודש הנוכחי; פריט בלי מחיר נספר ב-count אבל לא ב-total; אין נתונים => רשימה ריקה", () => {
  const thisMonth = nowMonth();
  const history = [{ name: "לחם", price: null, purchasedAt: `${thisMonth}-05T00:00:00.000Z` }];
  const current = monthlyProductBreakdown(history);
  assert.equal(current.length, 1);
  assert.equal(current[0].count, 1);
  assert.equal(current[0].total, 0);
  assert.equal(current[0].pricedCount, 0);
  assert.deepEqual(monthlyProductBreakdown([], "2026-08"), []);
  assert.deepEqual(monthlyProductBreakdown(null, "2026-08"), []);
});

test("pricePerUnit: רק כששניהם (מחיר וכמות) מספרים תקינים", () => {
  assert.equal(pricePerUnit({ price: 10, qty: 2 }), 5);
  assert.equal(pricePerUnit({ price: 10, qty: null }), null);
  assert.equal(pricePerUnit({ price: null, qty: 2 }), null);
  assert.equal(pricePerUnit({ price: 10, qty: 0 }), null);
  assert.equal(pricePerUnit({ price: 10, qty: -1 }), null);
  assert.equal(pricePerUnit({ price: "10", qty: 2 }), null);
});

test("budgetVsActual: אין תקציב מוגדר => over=false, לא בודה מספר", () => {
  const s = { ...createGroceryState(), monthlyBudget: null, history: [{ name: "חלב", price: 500, qty: 1, purchasedAt: "2026-09-01T00:00:00.000Z" }] };
  const r = budgetVsActual(s, { referenceMonth: "2026-09" });
  assert.equal(r.budget, null);
  assert.equal(r.over, false);
  assert.equal(r.spend.total, 500);
});

test("budgetVsActual: חריגה מזוהה רק כשיש גם תקציב וגם נתון בפועל", () => {
  const s = { ...createGroceryState(), monthlyBudget: 300, history: [{ name: "חלב", price: 500, qty: 1, purchasedAt: "2026-09-01T00:00:00.000Z" }] };
  const over = budgetVsActual(s, { referenceMonth: "2026-09" });
  assert.equal(over.over, true);
  const noData = budgetVsActual({ ...s, history: [] }, { referenceMonth: "2026-09" });
  assert.equal(noData.over, false);
});

test("budgetTrend: זמין רק אחרי לפחות 2 חודשים מלאים של נתונים", () => {
  const noHistory = budgetTrend([], { referenceMonth: "2026-09" });
  assert.equal(noHistory.available, false);
  assert.equal(noHistory.reason, "not_enough_months");

  const oneMonth = [{ name: "חלב", price: 100, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" }];
  assert.equal(budgetTrend(oneMonth, { referenceMonth: "2026-09" }).available, false);

  const twoMonths = [
    { name: "חלב", price: 100, qty: 1, purchasedAt: "2026-07-01T00:00:00.000Z" },
    { name: "חלב", price: 120, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "חלב", price: 200, qty: 1, purchasedAt: "2026-09-01T00:00:00.000Z" },
  ];
  const trend = budgetTrend(twoMonths, { referenceMonth: "2026-09" });
  assert.equal(trend.available, true);
  assert.equal(trend.baselineAvg, 110);
  assert.equal(trend.current, 200);
  assert.equal(trend.deltaPercent, Math.round(((200 - 110) / 110) * 100));
});

test("budgetTrend: יש 2 חודשים מלאים אבל אין נתון לחודש הנוכחי — עדיין לא זמין", () => {
  const history = [
    { name: "חלב", price: 100, qty: 1, purchasedAt: "2026-07-01T00:00:00.000Z" },
    { name: "חלב", price: 120, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
  ];
  const trend = budgetTrend(history, { referenceMonth: "2026-09" });
  assert.equal(trend.available, false);
  assert.equal(trend.reason, "no_current_data");
});

test("repeatProducts/repeatCategories: רק פריטים/קטגוריות שחוזרים על פני 2+ חודשים שונים", () => {
  const history = [
    { name: "חלב", category: "קירור", price: 6, qty: 1, purchasedAt: "2026-07-01T00:00:00.000Z" },
    { name: "חלב", category: "קירור", price: 6, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "בננות", category: "פירות וירקות", price: 8, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
  ];
  const products = repeatProducts(history);
  assert.deepEqual(products.map(p => p.name), ["חלב"]);
  assert.equal(products[0].count, 2);
  const cats = repeatCategories(history);
  assert.deepEqual(cats.map(c => c.category), ["קירור"]);
});

test("missingCategorizationItems: רק פריטים שנפלו ל'אחר' אוטומטית, לא כאלה שנבחרו ידנית", () => {
  let s = createGroceryState();
  s = quickAddItem(s, "דבר מוזר לגמרי");
  s = addItem(s, { name: "עוד דבר", category: "אחר" });
  const missing = missingCategorizationItems(s.items);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].name, "דבר מוזר לגמרי");
});

test("groceryAlerts: אך ורק שלוש התראות מוגדרות, כל אחת עם הסבר בעברית", () => {
  let s = createGroceryState();
  s.monthlyBudget = 100;
  s.history = [
    { name: "חלב", category: "קירור", price: 60, qty: 1, purchasedAt: "2026-07-01T00:00:00.000Z" },
    { name: "חלב", category: "קירור", price: 60, qty: 1, purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "חלב", category: "קירור", price: 500, qty: 1, purchasedAt: "2026-09-01T00:00:00.000Z" },
  ];
  s = quickAddItem(s, "דבר לא מזוהה");
  const alerts = groceryAlerts(s, { referenceMonth: "2026-09" });
  const ids = alerts.map(a => a.id).sort();
  assert.deepEqual(ids, ["increase_vs_baseline", "missing_categorization", "over_budget"]);
  for (const a of alerts) {
    assert.ok(a.message.length > 10);
    assert.ok(/[א-ת]/.test(a.message));
  }
});

test("groceryAlerts: בלי מספיק נתונים — פשוט אין התראה (לא מספר מומצא)", () => {
  const s = createGroceryState();
  s.monthlyBudget = 500;
  assert.deepEqual(groceryAlerts(s), []);
});

test("ensureGroceryState: תאימות אחורה לנתונים ישנים/חלקיים, בלי שינוי מיותר כשכבר תקין", () => {
  const legacy = { someOtherField: 1 };
  const fixed = ensureGroceryState(legacy);
  assert.ok(Array.isArray(fixed.items));
  assert.ok(Array.isArray(fixed.history));
  assert.ok(fixed.categoryDict);
  assert.ok(Array.isArray(fixed.receipts));
  const already = createGroceryState();
  assert.equal(ensureGroceryState(already), already);
});

test("ensureGroceryState: נתונים ישנים בלי receipts (מלפני פיצ'ר הקבלות) מקבלים מערך ריק, שאר השדות נשארים", () => {
  const legacy = { items: [{ id: "1", name: "חלב" }], history: [{ id: "2", name: "לחם", price: 10 }], categoryDict: { "חלב": "קירור" }, monthlyBudget: 500 };
  const fixed = ensureGroceryState(legacy);
  assert.deepEqual(fixed.receipts, []);
  assert.equal(fixed.items.length, 1);
  assert.equal(fixed.history[0].price, 10); // רשומת היסטוריה ישנה בלי store — לא נשברת
  assert.equal(fixed.monthlyBudget, 500);
});

// ---------- model.js: summarize() ----------
test("summarize: צורת הפלט עקבית עם שאר תתי-החברות (openTasks/flag/latestUpdate/nextPayment/daysToPay)", () => {
  const s = model.summarize(model.INIT);
  assert.equal(s.openTasks, 0);
  assert.equal(s.nextPayment, null);
  assert.equal(s.daysToPay, null);
  assert.equal(s.latestUpdate, null);
  assert.equal(s.flag, "green");
  assert.equal(s.groceryMonthlySpend, null); // אין עדיין שום רכישה מתועדת
});

test("summarize: openTasks סופר פריטים ברשימה, flag=amber בחריגת תקציב", () => {
  let s = quickAddItem(model.INIT, "חלב");
  s = quickAddItem(s, "עגבניות");
  const sum1 = model.summarize(s);
  assert.equal(sum1.openTasks, 2);
  assert.equal(sum1.flag, "green");

  const over = { ...s, monthlyBudget: 10, history: [{ name: "בשר", price: 500, qty: 1, purchasedAt: new Date().toISOString().slice(0, 7) + "-01T00:00:00.000Z" }] };
  const sum2 = model.summarize(over);
  assert.equal(sum2.flag, "amber");
  assert.equal(sum2.groceryMonthlySpend, 500); // ערוץ הקריאה של שבתאי/כספים לסך ההוצאה החודשית
});

test("summarize: חוסר סיווג גם הוא מרים דגל amber", () => {
  const s = quickAddItem(model.INIT, "דבר מוזר שלא מזוהה");
  const sum = model.summarize(s);
  assert.equal(sum.grocery.missingCategorization, 1);
  assert.equal(sum.flag, "amber");
});

test("summarize: קלט חסר/undefined לא קורס — נופל ל-INIT", () => {
  assert.doesNotThrow(() => model.summarize(undefined));
  assert.doesNotThrow(() => model.summarize(null));
});

// ---------- model.js: ensureHousehold (שוברים) ----------
test("ensureHousehold: INIT כולל vouchers ריק; נתונים ישנים בלי השדה מקבלים מערך ריק, שאר השדות נשארים", () => {
  assert.deepEqual(model.INIT.vouchers, []);
  const old = { items: [], history: [], categoryDict: {}, monthlyBudget: 50, receipts: [] }; // מלפני פיצ'ר השוברים
  const next = model.ensureHousehold(old);
  assert.deepEqual(next.vouchers, []);
  assert.equal(next.monthlyBudget, 50); // שום דבר קיים לא נדרס
});

test("ensureHousehold: נתונים שכבר תקינים (כולל vouchers) מוחזרים כמו שהם - בלי אובייקט חדש", () => {
  const valid = { ...model.INIT, vouchers: [{ id: "x" }] };
  assert.equal(model.ensureHousehold(valid), valid);
});

// ---------- הרשאות/נראות: household עצמאית מ-beit-hadash/כספים, שקד מוחרגת ----------
// #79 מוזג ל-main (b37a65c) ותוסף tests/company-visibility-matrix.test.mjs שם כבר כולל "household"
// ברמת lib/workspace.js (visibleCompanySlugs/canViewCompany/isHqVisible/isCompanyReadOnly) —
// הבדיקות כאן משלימות אותו ברמת שכבת היכולות הגולמית (lib/authz/capabilities.js) בלבד.
test("owner: גישה מלאה לחברת משק בית תמיד, גם בלי שום grant מפורש", () => {
  assert.equal(canAccessStateKey([], HOUSEHOLD_KEY, { isOwner: true }), true);
  assert.equal(canAccessStateKey([], HOUSEHOLD_KEY, { isOwner: true, write: true }), true);
});

test("ליאור (partner_household): רואה וכותבת למשק בית, גם בלי חבילת כספים כלשהי", () => {
  const grants = capabilitiesForTemplate("partner_household");
  assert.equal(canAccessStateKey(grants, HOUSEHOLD_KEY), true);
  assert.equal(canAccessStateKey(grants, HOUSEHOLD_KEY, { write: true }), true);
  assert.equal(canViewHq(grants), true);
  assert.deepEqual(visibleSharedCompanies(grants), ["household"]);
  // ואין לה בכך גישה לכספים או לבית חדש — התוסף עצמאי לגמרי
  assert.equal(can(grants, "finance.dashboard_budget.read"), false);
  assert.equal(can(grants, "company.beit-hadash.read"), false);
});

test("ליאור: חבילת כספים (B) לבדה לא נותנת גישה למשק בית — היכולות נפרדות בכוונה", () => {
  const financeOnly = capabilitiesForTemplate("partner_full_finance");
  assert.equal(canAccessStateKey(financeOnly, HOUSEHOLD_KEY), false);
  assert.deepEqual(visibleSharedCompanies(financeOnly).sort(), ["beit-hadash", "kesef"]);
});

test("שקד (designer_beit_hadash): אין לה שום גישה למשק בית, ולא רואה אותו ברשימת החברות המשותפות", () => {
  const shaked = capabilitiesForTemplate("designer_beit_hadash");
  assert.equal(canAccessStateKey(shaked, HOUSEHOLD_KEY), false);
  assert.equal(canAccessStateKey(shaked, HOUSEHOLD_KEY, { write: true }), false);
  assert.equal(can(shaked, "company.household.read"), false);
  assert.equal(can(shaked, "company.household.write"), false);
  assert.deepEqual(visibleSharedCompanies(shaked), ["beit-hadash"]);
  assert.equal(canViewHq(shaked), false);
});

test("זר (בלי שום grant): אין גישה למשק בית", () => {
  assert.equal(canAccessStateKey([], HOUSEHOLD_KEY), false);
  assert.deepEqual(visibleSharedCompanies([]), []);
});

// ================= קבלות: שדה חנות, רישום קבלה, ניתוח לפי חנות =================

// ---------- שדה store: תאימות אחורה ----------
test("markPurchased: שדה store אופציונלי, נשמר null כברירת מחדל (תאימות אחורה עם היסטוריה ישנה)", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id, { price: 6.9 });
  assert.equal(s2.history[0].store, null);
  assert.equal(s2.history[0].receiptId, null);
});

test("markPurchased: אפשר להעביר שם חנות, מנורמל (טרים), ריק => null", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id, { price: 6.9, store: "  שופרסל  " });
  assert.equal(s2.history[0].store, "שופרסל");
  const s3 = markPurchased(s1, s1.items[0].id, { price: 6.9, store: "   " });
  assert.equal(s3.history[0].store, null);
});

test("updateHistoryEntry: אפשר לעדכן/לתקן חנות בדיעבד, מנורמל בדיוק כמו ב-markPurchased", () => {
  const s1 = quickAddItem(createGroceryState(), "חלב");
  const s2 = markPurchased(s1, s1.items[0].id);
  const s3 = updateHistoryEntry(s2, s2.history[0].id, { store: " רמי לוי " });
  assert.equal(s3.history[0].store, "רמי לוי");
});

test("knownStores: רשימת שמות חנויות ייחודיים, ממוינים, מהיסטוריה ומקבלות, בלי כפילויות", () => {
  let s = createGroceryState();
  s = { ...s, history: [{ name: "א", store: "שופרסל" }, { name: "ב", store: "רמי לוי" }, { name: "ג", store: "שופרסל" }, { name: "ד", store: null }] };
  assert.deepEqual(knownStores(s), ["רמי לוי", "שופרסל"]);
});

// ---------- רישום קבלה (receipt) ----------
test("logReceipt: מתוך פריטי הרשימה — עוברים ל-history עם store/receiptId/date משותפים, יורדים מ-items", () => {
  let s = quickAddItem(createGroceryState(), "חלב");
  s = quickAddItem(s, "לחם");
  const [milk, bread] = s.items;
  const { state: next, receiptId } = logReceipt(s, {
    store: "שופרסל", date: "2026-09-20",
    listItems: [{ id: milk.id, price: 7 }, { id: bread.id, price: 12 }],
  });
  assert.ok(receiptId);
  assert.equal(next.items.length, 0);
  assert.equal(next.history.length, 2);
  assert.ok(next.history.every(h => h.store === "שופרסל" && h.receiptId === receiptId));
  assert.equal(next.receipts.length, 1);
  assert.equal(next.receipts[0].store, "שופרסל");
  assert.equal(next.receipts[0].date, "2026-09-20");
  assert.deepEqual(next.receipts[0].images, []);
});

test("logReceipt: שורות אד-הוק (לא מהרשימה בכלל) — קטגוריה מזוהה אוטומטית, מחיר/כמות אופציונליים", () => {
  const s = createGroceryState();
  const { state: next, receiptId } = logReceipt(s, {
    store: "רמי לוי", date: "2026-09-21",
    adHocItems: [{ name: "שוקולד", price: 8.5, qty: 2 }, { name: "דבר בלי מחיר" }],
  });
  assert.equal(next.history.length, 2);
  const choc = next.history.find(h => h.name === "שוקולד");
  assert.equal(choc.price, 8.5);
  assert.equal(choc.qty, 2);
  assert.equal(choc.store, "רמי לוי");
  assert.equal(choc.receiptId, receiptId);
  assert.equal(choc.category, FALLBACK_CATEGORY); // "שוקולד" לא במילון ברירת המחדל
  const noPrice = next.history.find(h => h.name === "דבר בלי מחיר");
  assert.equal(noPrice.price, null); // לא מומצא
});

test("logReceipt: promo עובר (ומנורמל) גם משורות רשימה וגם משורות אד-הוק, null כשלא צוין", () => {
  let s = quickAddItem(createGroceryState(), "קוטג");
  const item = s.items[0];
  const { state: next } = logReceipt(s, {
    store: "שופרסל",
    listItems: [{ id: item.id, price: 7, promo: "  2 ב-14  " }],
    adHocItems: [{ name: "שוקולד", price: 8.5, promo: "מועדון" }, { name: "במבה", price: 6 }],
  });
  assert.equal(next.history.find(h => h.name === "קוטג").promo, "2 ב-14");
  assert.equal(next.history.find(h => h.name === "שוקולד").promo, "מועדון");
  assert.equal(next.history.find(h => h.name === "במבה").promo, null);
});

test("logReceipt: משלב פריטי רשימה ואד-הוק תחת אותה קבלה (receiptId משותף)", () => {
  let s = quickAddItem(createGroceryState(), "ביצים");
  const egg = s.items[0];
  const { state: next, receiptId } = logReceipt(s, {
    store: "יינות ביתן",
    listItems: [{ id: egg.id, price: 15 }],
    adHocItems: [{ name: "מגבונים", price: 20 }],
  });
  assert.equal(next.history.length, 2);
  assert.ok(next.history.every(h => h.receiptId === receiptId));
  assert.equal(next.receipts[0].store, "יינות ביתן");
});

test("logReceipt: בלי שם חנות תקין — לא עושה כלום ולא זורק", () => {
  let s = quickAddItem(createGroceryState(), "חלב");
  const { state: next, receiptId } = logReceipt(s, { store: "   ", listItems: [{ id: s.items[0].id, price: 5 }] });
  assert.equal(receiptId, null);
  assert.equal(next, s);
});

test("logReceipt: חנות תקינה אבל שתי הרשימות ריקות — לא עושה כלום", () => {
  const s = createGroceryState();
  const { state: next, receiptId } = logReceipt(s, { store: "שופרסל", listItems: [], adHocItems: [] });
  assert.equal(receiptId, null);
  assert.equal(next, s);
});

test("logReceipt: מזהה פריט רשימה שלא קיים (id זר) מתעלם ממנו בשקט, לא קורס", () => {
  const s = quickAddItem(createGroceryState(), "חלב");
  const { state: next } = logReceipt(s, { store: "שופרסל", listItems: [{ id: "לא-קיים", price: 5 }], adHocItems: [{ name: "לחם", price: 10 }] });
  assert.equal(next.history.length, 1); // רק האד-הוק נקלט
  assert.equal(next.items.length, 1); // הפריט המקורי לא נגע בו
});

test("logReceipt: historyUpdates - ממלא מחיר על רכישה שכבר סומנה 'נרכש' בלי מחיר (הזרימה: סימון בזמן הקנייה, סריקת קבלה אחר כך)", () => {
  let s = quickAddItem(createGroceryState(), "פיצה");
  s = markPurchased(s, s.items[0].id); // סומן "נרכש" בלי מחיר (צ'קבוקס בזמן הקנייה) - בדיוק התרחיש שLiron תיאר
  const historyId = s.history[0].id;
  assert.equal(s.history[0].price, null);
  assert.equal(s.history[0].receiptId, null);
  const { state: next, receiptId } = logReceipt(s, { store: "חצי חינם", date: "2026-10-03", historyUpdates: [{ id: historyId, price: 12, qty: 1, promo: "2 ב-20" }] });
  assert.ok(receiptId);
  assert.equal(next.history.length, 1); // לא נוצרה שורה כפולה - אותה רשומה עודכנה
  assert.equal(next.history[0].id, historyId);
  assert.equal(next.history[0].price, 12);
  assert.equal(next.history[0].promo, "2 ב-20");
  assert.equal(next.history[0].store, "חצי חינם");
  assert.equal(next.history[0].receiptId, receiptId);
  assert.equal(next.receipts[0].store, "חצי חינם");
});

test("logReceipt: historyUpdates משולב עם listItems/adHocItems תחת אותה קבלה; id זר מתעלם בשקט", () => {
  let s = quickAddItem(createGroceryState(), "פיצה");
  s = markPurchased(s, s.items[0].id);
  const historyId = s.history[0].id;
  s = quickAddItem(s, "חלב");
  const activeId = s.items[0].id;
  const { state: next, receiptId } = logReceipt(s, {
    store: "חצי חינם",
    listItems: [{ id: activeId, price: 6 }],
    adHocItems: [{ name: "שוקולד", price: 8 }],
    historyUpdates: [{ id: historyId, price: 12 }, { id: "לא-קיים", price: 99 }],
  });
  assert.equal(next.history.length, 3);
  assert.ok(next.history.every(h => h.receiptId === receiptId && h.store === "חצי חינם"));
  assert.equal(next.history.find(h => h.id === historyId).price, 12);
  assert.equal(next.items.length, 0); // "חלב" ירד מהרשימה הפעילה
});

test("logReceipt: historyUpdates לבדו (בלי listItems/adHocItems) מספיק כדי לרשום קבלה", () => {
  let s = quickAddItem(createGroceryState(), "פיצה");
  s = markPurchased(s, s.items[0].id);
  const { receiptId } = logReceipt(s, { store: "חצי חינם", historyUpdates: [{ id: s.history[0].id, price: 12 }] });
  assert.ok(receiptId);
});

test("updateReceiptImages: מעדכן את מערך התמונות של קבלה קיימת בלבד", () => {
  let s = createGroceryState();
  const { state: withReceipt, receiptId } = logReceipt(s, { store: "שופרסל", adHocItems: [{ name: "לחם", price: 10 }] });
  const img = { id: "i1", path: "p/1.jpg", name: "1.jpg", mime: "image/jpeg", size: 100, createdAt: new Date().toISOString() };
  const next = updateReceiptImages(withReceipt, receiptId, [img]);
  assert.deepEqual(next.receipts[0].images, [img]);
  const unchanged = updateReceiptImages(withReceipt, "לא-קיים", [img]);
  assert.deepEqual(unchanged.receipts, withReceipt.receipts); // receiptId זר: לא עושה כלום, לא זורק
});

test("removeReceiptRecord: מוחק את הקבלה וכל שורות ההיסטוריה המקושרות אליה, לא נוגע בשום דבר אחר", () => {
  let s = quickAddItem(createGroceryState(), "משהו אחר");
  const otherId = s.items[0].id;
  s = markPurchased(s, otherId, { price: 99 }); // רכישה לא קשורה - חייבת להישאר
  const { state: s2, receiptId } = logReceipt(s, { store: "חצי חינם", adHocItems: [{ name: "חטיפי פיצה גבינה", price: 12 }] });
  assert.equal(s2.receipts.length, 1);
  assert.equal(s2.history.length, 2);
  const s3 = removeReceiptRecord(s2, receiptId);
  assert.equal(s3.receipts.length, 0);
  assert.equal(s3.history.length, 1);
  assert.equal(s3.history[0].name, "משהו אחר"); // הרכישה הלא-קשורה נשארה בדיוק כמו שהייתה
});

test("removeReceiptRecord: receiptId לא קיים - לא עושה כלום, לא זורק", () => {
  const s = createGroceryState();
  assert.equal(removeReceiptRecord(s, "לא-קיים"), s);
});

// ---------- ניתוח לפי חנות ----------
test("storeTotals: סך הוצאה וממוצע להזמנה, רק מרשומות עם מחיר תקין וחנות ידועה", () => {
  const history = [
    { name: "א", price: 100, store: "שופרסל", purchasedAt: "2026-08-01T00:00:00.000Z" },
    { name: "ב", price: 50, store: "שופרסל", purchasedAt: "2026-08-05T00:00:00.000Z" },
    { name: "ג", price: 30, store: "רמי לוי", purchasedAt: "2026-08-06T00:00:00.000Z" },
    { name: "ד", price: null, store: "שופרסל", purchasedAt: "2026-08-07T00:00:00.000Z" }, // בלי מחיר - לא נספר
    { name: "ה", price: 40, store: null, purchasedAt: "2026-08-08T00:00:00.000Z" }, // בלי חנות - לא נספר
  ];
  const totals = storeTotals(history);
  assert.deepEqual(totals.map(t => t.store), ["שופרסל", "רמי לוי"]);
  const shufersal = totals.find(t => t.store === "שופרסל");
  assert.equal(shufersal.total, 150);
  assert.equal(shufersal.count, 2);
  assert.equal(shufersal.avgItemPrice, 75);
});

test("storeTotals: אין נתוני מחיר/חנות בכלל => רשימה ריקה (UI מציג 'אין מספיק נתונים')", () => {
  assert.deepEqual(storeTotals([]), []);
  assert.deepEqual(storeTotals([{ name: "א", price: null, store: "שופרסל" }]), []);
});

test("mostPurchasedProducts: byFrequency לפי מספר רכישות, bySpend רק מרשומות עם מחיר תקין", () => {
  const history = [
    { name: "חלב", price: 6, category: "קירור" }, { name: "חלב", price: 7, category: "קירור" }, { name: "חלב", price: null, category: "קירור" },
    { name: "לחם", price: 100, category: "יבשים ומזווה" },
  ];
  const { byFrequency, bySpend } = mostPurchasedProducts(history);
  assert.equal(byFrequency[0].name, "חלב");
  assert.equal(byFrequency[0].count, 3);
  assert.equal(bySpend[0].name, "לחם"); // 100 > 13 (סך החלב עם מחיר תקין)
  assert.equal(bySpend[0].total, 100);
  const milkSpend = bySpend.find(b => b.name === "חלב");
  assert.equal(milkSpend.total, 13);
});

test("mostPurchasedProducts: זהות מוצר מדויקת (productKey) - מותג/גודל שונה לא מתערבב עם מוצר כללי באותו שם", () => {
  const history = [
    { name: "מגבונים", price: 10 },
    { name: "מגבונים", brand: "אריאל", variant: "72 יח'", price: 20 },
    { name: "מגבונים", brand: "אריאל", variant: "72 יח'", price: 22 },
  ];
  const { byFrequency } = mostPurchasedProducts(history);
  assert.equal(byFrequency.length, 2); // שתי זהויות נפרדות, לא אחת
  const generic = byFrequency.find(p => p.name === "מגבונים");
  const branded = byFrequency.find(p => p.name.startsWith("מגבונים ·"));
  assert.equal(generic.count, 1);
  assert.equal(branded.count, 2);
  assert.equal(branded.name, "מגבונים · אריאל · 72 יח'");
});

test("mostPurchasedCategories: אותו עיקרון, לפי קטגוריה", () => {
  const history = [
    { name: "א", category: "קירור", price: 10 }, { name: "ב", category: "קירור", price: 20 }, { name: "ג", category: "ניקיון", price: 5 },
  ];
  const { byFrequency, bySpend } = mostPurchasedCategories(history);
  assert.equal(byFrequency[0].key, "קירור");
  assert.equal(byFrequency[0].count, 2);
  assert.equal(bySpend[0].key, "קירור");
  assert.equal(bySpend[0].total, 30);
});

test("cheapestStoreSeen: 'החנות הזולה ביותר שראינו' — רק למוצר עם מחיר מ-2+ חנויות שונות", () => {
  const history = [
    { name: "חלב", price: 6.9, store: "שופרסל" },
    { name: "חלב", price: 5.5, store: "רמי לוי" },
    { name: "חלב", price: 6.2, store: "יינות ביתן" },
    { name: "לחם", price: 10, store: "שופרסל" }, // חנות יחידה — לא מספיק נתונים
  ];
  const facts = cheapestStoreSeen(history);
  assert.equal(facts.length, 1); // רק "חלב", לא "לחם"
  const milk = facts[0];
  assert.equal(milk.name, "חלב");
  assert.equal(milk.cheapestStore, "רמי לוי");
  assert.equal(milk.cheapestPrice, 5.5);
  assert.equal(milk.stores.length, 3);
});

test("cheapestStoreSeen: אין שום מוצר עם 2+ חנויות => רשימה ריקה, בלי מספר מומצא", () => {
  assert.deepEqual(cheapestStoreSeen([]), []);
  assert.deepEqual(cheapestStoreSeen([{ name: "חלב", price: 6, store: "שופרסל" }]), []);
});

test("cheapestStoreSeen: מוצר כללי מסומן generic:true; מותג/גודל ספציפי לא מתערבב עם הכללי", () => {
  const history = [
    { name: "מגבונים", price: 10, store: "שופרסל" },
    { name: "מגבונים", price: 9, store: "רמי לוי" }, // "מגבונים" כללי - 2 חנויות, משווים
    { name: "מגבונים", brand: "אריאל", variant: "72 יח'", price: 25, store: "שופרסל" }, // חנות יחידה לזהות הזו - לא מספיק
  ];
  const facts = cheapestStoreSeen(history);
  assert.equal(facts.length, 1); // רק הכללי יש לו 2+ חנויות
  assert.equal(facts[0].name, "מגבונים");
  assert.equal(facts[0].generic, true);
  assert.equal(facts[0].cheapestStore, "רמי לוי");
});

// ---------- זהות מוצר (brand/variant) ----------
test("productKey/productDisplayName/isGenericIdentity: שם+מותג+וריאנט, ריק=פריט כללי", () => {
  assert.equal(productKey({ name: "מגבונים" }), "מגבונים||");
  assert.equal(productKey({ name: "מגבונים", brand: "אריאל", variant: "72 יח'" }), "מגבונים|אריאל|72 יח'");
  assert.equal(productKey({ name: " מגבונים ", brand: "ARIEL" }), productKey({ name: "מגבונים", brand: "ariel" }));
  assert.equal(productDisplayName({ name: "מגבונים" }), "מגבונים");
  assert.equal(productDisplayName({ name: "מגבונים", brand: "אריאל" }), "מגבונים · אריאל");
  assert.equal(productDisplayName({ name: "מגבונים", brand: "אריאל", variant: "72 יח'" }), "מגבונים · אריאל · 72 יח'");
  assert.equal(isGenericIdentity({ name: "מגבונים" }), true);
  assert.equal(isGenericIdentity({ name: "מגבונים", brand: "אריאל" }), false);
});

test("productKey: אותן מילים בסדר אחר הן אותה זהות קנונית - אין פיצול היסטוריה מיותר (דווח: לירון)", () => {
  assert.equal(productKey({ name: "אפונה עדינה קפואה" }), productKey({ name: "אפונה קפואה עדינה" }));
  assert.equal(productKey({ name: "רוטב סויה" }), productKey({ name: "סויה רוטב" }));
  // עדיין לא אותו דבר כש-המילים עצמן שונות (לא רק הסדר) - "אפונה עדינה" לא זהה ל"אפונה עדינה קפואה".
  assert.notEqual(productKey({ name: "אפונה עדינה" }), productKey({ name: "אפונה עדינה קפואה" }));
});

test("findSimilarProduct: מציע זהות קיימת כש-יש חפיפת מילים חד-כיוונית, לא כש-כבר אותה זהות קנונית", () => {
  const known = [
    { name: "אפונה עדינה קפואה", brand: "", variant: "" },
    { name: "חלב 3% תנובה", brand: "", variant: "" },
  ];
  // "אפונה עדינה" (חסרה "קפואה") - תת-קבוצת מילים של הפריט הקיים - מוצע, לא נחסם.
  const suggestion = findSimilarProduct(known, "אפונה עדינה");
  assert.equal(suggestion.name, "אפונה עדינה קפואה");
  // אותן מילים בדיוק (סדר שונה) - זו כבר אותה זהות קנונית, לא "הצעה" נפרדת.
  assert.equal(findSimilarProduct(known, "אפונה קפואה עדינה"), null);
  // מוצר לגמרי לא קשור - אין הצעה.
  assert.equal(findSimilarProduct(known, "קוטג'"), null);
  // קלט ריק/חסר לא קורס.
  assert.equal(findSimilarProduct(known, ""), null);
  assert.equal(findSimilarProduct(null, "אפונה"), null);
  assert.equal(findSimilarProduct([], "אפונה"), null);
});

test("איחוד מוצרים: מציע רק שם קצר/מפורט תואם, ובאישור מחבר היסטוריה בלי למחוק רכישות", () => {
  const state = {
    ...createGroceryState(),
    items: [{ id: "active", name: "אפונה עדינה", brand: "", variant: "" }],
    history: [
      { id: "one", name: "אפונה עדינה", brand: "", variant: "", price: 9, receiptId: "r1" },
      { id: "two", name: "אפונה עדינה קפואה", brand: "", variant: "", price: 12, receiptId: "r2" },
      { id: "three", name: "אפונה עדינה", brand: "מותג א", variant: "", price: 10 },
      { id: "four", name: "אפונה עדינה קפואה", brand: "מותג ב", variant: "", price: 11 },
    ],
  };
  const candidates = productMergeCandidates(state);
  assert.equal(candidates.length, 1); // המותגים המפורשים השונים לא מוצעים לאיחוד
  assert.equal(candidates[0].source.name, "אפונה עדינה");
  assert.equal(candidates[0].target.name, "אפונה עדינה קפואה");
  const merged = mergeProductIdentity(state, candidates[0].source, candidates[0].target);
  assert.equal(merged.history.length, 4); // לא נמחקה אף רכישה
  assert.equal(merged.history[0].name, "אפונה עדינה קפואה");
  assert.equal(merged.history[0].price, 9);
  assert.equal(merged.history[0].receiptId, "r1");
  assert.equal(merged.items[0].name, "אפונה עדינה קפואה");
});

test("findActiveDuplicate: עם זהות (brand/variant) - פריט כללי ופריט ממותג באותו שם לא נחסמים זה מול זה", () => {
  const s0 = addItem(createGroceryState(), { name: "מגבונים" }); // כללי, בלי מותג
  assert.equal(findActiveDuplicate(s0.items, "מגבונים").name, "מגבונים"); // כפילות כללית - נתפס
  assert.equal(findActiveDuplicate(s0.items, "מגבונים", { brand: "אריאל" }), null); // מותג שונה - לא כפילות
  const s1 = addItem(s0, { name: "מגבונים", brand: "אריאל", variant: "72 יח'" });
  assert.equal(findActiveDuplicate(s1.items, "מגבונים", { brand: "אריאל", variant: "72 יח'" }).brand, "אריאל");
  assert.equal(findActiveDuplicate(s1.items, "מגבונים", { brand: "פמפרס" }), null); // מותג אחר - לא כפילות
});

test("productHistory/productPriceSummary: רק לאותה זהות מוצר בדיוק; generic מצוין; בלי מספיק נתונים => null", () => {
  const history = [
    { name: "מגבונים", price: 10, store: "שופרסל", purchasedAt: "2026-09-01T00:00:00.000Z" },
    { name: "מגבונים", price: 8, store: "רמי לוי", purchasedAt: "2026-09-10T00:00:00.000Z" },
    { name: "מגבונים", brand: "אריאל", variant: "72 יח'", price: 25, store: "שופרסל", purchasedAt: "2026-09-05T00:00:00.000Z" },
  ];
  const genericHist = productHistory(history, { name: "מגבונים" });
  assert.equal(genericHist.length, 2); // לא כולל את הממותג
  assert.equal(genericHist[0].purchasedAt, "2026-09-10T00:00:00.000Z"); // חדש קודם

  const genericSummary = productPriceSummary(history, { name: "מגבונים" });
  assert.equal(genericSummary.generic, true);
  assert.equal(genericSummary.last.price, 8);
  assert.equal(genericSummary.lowest.price, 8);
  assert.equal(genericSummary.lowest.store, "רמי לוי");

  const brandedSummary = productPriceSummary(history, { name: "מגבונים", brand: "אריאל", variant: "72 יח'" });
  assert.equal(brandedSummary.generic, false);
  assert.equal(brandedSummary.last.price, 25);

  const none = productPriceSummary(history, { name: "דבר שלא קיים" });
  assert.equal(none.last, null);
  assert.equal(none.lowest, null);
  assert.equal(none.count, 0);
});

test("knownProducts: זהויות ייחודיות (שם+מותג+וריאנט) מרשימה פעילה + היסטוריה, ממוין", () => {
  let s = addItem(createGroceryState(), { name: "חלב" });
  s = addItem(s, { name: "מגבונים", brand: "אריאל", variant: "72 יח'" });
  s = { ...s, history: [{ name: "חלב" }, { name: "לחם" }] }; // "חלב" כבר קיים גם ברשימה - לא כפול
  const known = knownProducts(s);
  assert.equal(known.length, 3);
  assert.deepEqual(known.map(p => p.name), ["חלב", "לחם", "מגבונים"]); // מיון לפי he-compare
});

test("identityMismatchWarning: מותג/וריאנט ידועים שלא מופיעים בטקסט הסריקה - אזהרה; מוזכרים - בלי אזהרה; פריט כללי - בלי אזהרה", () => {
  assert.equal(identityMismatchWarning({ brand: "אריאל", variant: "72 יח'" }, "חטיפי פיצה גבינה"), true);
  assert.equal(identityMismatchWarning({ brand: "אריאל", variant: "72 יח'" }, "מגבונים אריאל 72 יח'"), false);
  assert.equal(identityMismatchWarning({ brand: "Ariel" }, "מגבונים ARIEL רך"), false); // לא רגיש לרישיות (מותג לועזי)
  assert.equal(identityMismatchWarning({}, "מגבונים כלשהם"), false); // פריט כללי - אין על מה להזהיר
  assert.equal(identityMismatchWarning({ brand: "אריאל" }, ""), false); // אין טקסט סריקה - לא קובעים כלום
});

test("שחזור: פריט שסומן בטעות כנרכש חוזר לרשימה ולא נשאר בהיסטוריה", () => {
  let state = grocery.createGroceryState();
  ({ state } = { state: grocery.quickAddItem(state, "מלפפון") });
  const id = state.items[0].id;
  state = grocery.markPurchased(state, id, { price: 5, store: "שופרסל" });
  assert.equal(state.items.length, 0);
  assert.equal(state.history.length, 1);
  const historyId = state.history[0].id;
  state = grocery.restoreToList(state, historyId);
  assert.equal(state.history.length, 0);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].name, "מלפפון");
  assert.equal(state.items[0].purchased, false);
  assert.notEqual(state.items[0].id, id); // מזהה חדש, לא מתנגש עם השורה הישנה
});

test("שחזור מקבלה: הפריט חוזר לרשימה, ושאר שורות אותה קבלה לא נפגעות", () => {
  let state = grocery.createGroceryState();
  ({ state } = { state: grocery.quickAddItem(state, "עגבניות") });
  const { state: afterReceipt, receiptId } = grocery.logReceipt(state, {
    store: "רמי לוי", listItems: [{ id: state.items[0].id, price: 8 }], adHocItems: [{ name: "לחם", price: 12 }],
  });
  state = afterReceipt;
  assert.equal(state.history.length, 2);
  const tomatoEntry = state.history.find(h => h.name === "עגבניות");
  state = grocery.restoreToList(state, tomatoEntry.id);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].name, "לחם");
  assert.equal(state.receipts.length, 1); // הקבלה עדיין רלוונטית לשורה שנשארה
  assert.equal(state.items.some(i => i.name === "עגבניות"), true);
});

test("שחזור מקבלה עם שורה יחידה: מוחק גם את רשומת הקבלה הריקה", () => {
  let state = grocery.createGroceryState();
  const { state: afterReceipt } = grocery.logReceipt(state, { store: "ויקטורי", adHocItems: [{ name: "חלב", price: 6 }] });
  state = afterReceipt;
  assert.equal(state.receipts.length, 1);
  state = grocery.restoreToList(state, state.history[0].id);
  assert.equal(state.receipts.length, 0);
  assert.equal(state.history.length, 0);
});

test("שחזור עם מזהה לא קיים לא משנה כלום", () => {
  const state = grocery.createGroceryState();
  assert.equal(grocery.restoreToList(state, "no-such-id"), state);
});

test("groupByRoute: פריט עם קטגוריה לא מוכרת מוצג תחת 'אחר' ולא נעלם מהתצוגה", () => {
  const items = [{ id: "1", name: "ביצים", category: "קטגוריה-ישנה", priority: "רגיל" }, { id: "2", name: "חלב", category: undefined, priority: "רגיל" }];
  const groups = groupByRoute(items);
  assert.deepEqual(groups.map(g => g.category), ["אחר"]);
  assert.equal(groups[0].items.length, 2);
});

test("rememberedCategory: פריט שסווג בעבר חוזר לאותה קטגוריה, גם בסדר מילים אחר, וגובר על זיהוי אוטומטי", async () => {
  const { rememberedCategory, quickAddItem, addItem, createGroceryState } = await import("../companies/household/grocery-model.js");
  let s = createGroceryState();
  s = { ...s, history: [
    { id: "h1", name: "ביצים חופש", category: "קירור", purchasedAt: "2026-11-01T10:00:00Z" },
    { id: "h2", name: "חופש ביצים", category: "יבשים ומזווה", purchasedAt: "2026-12-01T10:00:00Z" },
    { id: "h3", name: "משהו", category: "אחר", purchasedAt: "2026-12-02T10:00:00Z" },
  ] };
  assert.equal(rememberedCategory(s, "ביצים חופש"), "יבשים ומזווה", "העדכנית גוברת");
  assert.equal(rememberedCategory(s, "לא קיים"), null);
  const added = quickAddItem(s, "חופש  ביצים");
  assert.equal(added.items.at(-1).category, "יבשים ומזווה");
  assert.equal(added.items.at(-1).categoryAuto, true);
  const manual = addItem(s, { name: "ביצים חופש", category: "ניקיון" });
  assert.equal(manual.items.at(-1).category, "ניקיון", "בחירה ידנית עכשיו גוברת על הזיכרון");
});

test("rememberedCategory: קטגוריה אמיתית מועדפת על 'אחר', ושינוי ידני של פריט ברשימה נזכר", async () => {
  const { rememberedCategory, quickAddItem, updateItem, removeItem, createGroceryState } = await import("../companies/household/grocery-model.js");
  let s = createGroceryState();
  s = { ...s, history: [{ id: "a", name: "טחינה", category: "יבשים ומזווה", purchasedAt: "2026-10-01T10:00:00Z" }, { id: "b", name: "טחינה", category: "אחר", purchasedAt: "2026-12-01T10:00:00Z" }] };
  assert.equal(rememberedCategory(s, "טחינה"), "יבשים ומזווה");
  s = quickAddItem(createGroceryState(), "אבקת כביסה מיוחדת");
  const id = s.items[0].id;
  s = updateItem(s, id, { category: "טיפוח" });
  s = removeItem(s, id);
  assert.equal(rememberedCategory(s, "אבקת כביסה מיוחדת"), null, "פריט שנמחק מהרשימה ולא נקנה לא נשמר בזיכרון");
});

test("detectCategory: מילת מפתח שנלמדה לשם מלא גוברת על מילת ברירת מחדל קצרה", async () => {
  const { detectCategory, addCategoryKeyword, DEFAULT_CATEGORY_DICT } = await import("../companies/household/grocery-model.js");
  const short = Object.keys(DEFAULT_CATEGORY_DICT).find(k => k.length >= 2);
  const defaultCat = DEFAULT_CATEGORY_DICT[short];
  const other = ["פירות וירקות", "טיפוח"].find(c => c !== defaultCat);
  const dict = addCategoryKeyword(DEFAULT_CATEGORY_DICT, `${short} מיוחד`, other);
  assert.equal(detectCategory(`${short} מיוחד`, dict), other);
  assert.equal(detectCategory(short, dict), defaultCat);
});

test("custom category: add, route before אחר, learned item, remove moves items to אחר", async () => {
  const g = await import("../companies/household/grocery-model.js");
  let s = g.addCategory(g.createGroceryState(), " מאפים ");
  assert.deepEqual(g.categoriesOf(s).slice(-2), ["מאפים", "אחר"]);
  assert.equal(g.addCategory(s, "מאפים"), s);
  s = g.addItem(s, { name: "בורקס", category: "מאפים" });
  assert.equal(s.items[0].category, "מאפים");
  assert.equal(g.groupByRoute(s.items, g.categoriesOf(s))[0].category, "מאפים");
  assert.equal(g.rememberedCategory(s, "בורקס"), "מאפים");
  s = g.removeCategory(s, "מאפים");
  assert.equal(s.items[0].category, "אחר");
  assert.equal(g.removeCategory(s, "קירור"), s);
});

test("quantity: parsed from quick entry, remembered from the last purchase", async () => {
  const g = await import("../companies/household/grocery-model.js");
  assert.deepEqual(g.parseQuickEntry("ביצים 18"), { name: "ביצים", qty: 18 });
  assert.deepEqual(g.parseQuickEntry("12 ביצים"), { name: "ביצים", qty: 12 });
  assert.deepEqual(g.parseQuickEntry("חלב 3%"), { name: "חלב 3%", qty: null });
  assert.deepEqual(g.parseQuickEntry("שמן 1 ליטר"), { name: "שמן 1 ליטר", qty: null });
  assert.deepEqual(g.parseQuickEntry("מגבונים 72", ["מגבונים 72"]), { name: "מגבונים 72", qty: null });
  let s = g.quickAddItem(g.createGroceryState(), "ביצים 18");
  s = g.markPurchased(s, s.items[0].id);
  s = g.quickAddItem(s, "ביצים");
  assert.equal(s.items[0].qty, 18);
  s = g.markPurchased(g.updateItem(s, s.items[0].id, { qty: 12 }), s.items[0].id, { purchasedAt: "2099-01-01T00:00:00.000Z" });
  assert.deepEqual(g.pastQuantities(s.history, { name: "ביצים" }), [12, 18]);
});

test("monthlyAverages: averages over complete months, falls back to the current one", async () => {
  const g = await import("../companies/household/grocery-model.js");
  const buy = (month, qty, price = null) => ({ name: "ביצים", category: "קירור", qty, price, purchasedAt: `${month}-10T00:00:00.000Z` });
  const history = [buy("2026-10", 12, 14), buy("2026-10", 18, 20), buy("2026-11", 18), buy("2026-12", 12)];
  const r = g.monthlyAverages(history, "2026-12");
  assert.equal(r.months, 2);
  assert.equal(r.partial, false);
  assert.equal(r.avgSpend, 17);
  assert.deepEqual([r.rows[0].avgQty, r.rows[0].avgPurchases, r.rows[0].thisMonth], [24, 1.5, 12]);
  const first = g.monthlyAverages([buy("2026-12", null)], "2026-12");
  assert.equal(first.partial, true);
  assert.equal(first.rows[0].avgQty, 1);
});
