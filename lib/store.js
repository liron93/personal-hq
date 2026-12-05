"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import { supabase } from "./supabase.js";
import { resolveAccess, routeForKey, isSharedKey } from "./workspace.js";

/*
  שכבת האחסון של personal-hq.
  המקור האמיתי הוא Supabase (טבלת company_state, שורה לכל משתמש+חברה).
  כגיבוי מקומי ולעבודה בלי רשת — נשמר עותק תמיד גם ב-localStorage,
  וכשיש רשת שוב הוא מסונכרן חזרה קדימה.
  כל תת-חברה — כולל קריירה — עובדת מול אותו useStore, באותה דרך בדיוק:
  אין מסלול אחסון מיוחד לאף מפתח. בלי התחברות עובדים מול העותק המקומי
  בלבד (localStorage), ועם משתמש מחובר זה מסתנכרן ל-Supabase ברקע.

  כשל בסנכרון לענן לעולם לא מוחק או דורס את הנתון המקומי — save() תמיד
  כותבת ל-localStorage קודם, בלי תלות בתוצאה של הקריאה לענן. useStore()
  חושף את מצב הסנכרון בפועל (sync) כדי שהממשק יציג חיווי אמין במקום
  להעמיד פנים שהסנכרון הצליח.
*/

function loadLocal(key) {
  if (typeof window === "undefined") return null;
  try { const r = window.localStorage.getItem(key); return r ? JSON.parse(r) : null; } catch { return null; }
}
function saveLocal(key, value) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

// ה-cache המקומי מופרד לפי משתמש: מפתח גלובלי אחד למכשיר היה גורם לכך שמשתמש שמתחבר באותו דפדפן
// יקבל את הנתונים של קודמו, ואז useStore היה מעלה אותם לענן תחת החשבון שלו. כשיש משתמש מחובר
// קוראים וכותבים רק את המפתח שלו. המפתח הישן (בלי משתמש) משמש רק במצב בלי התחברות, ולעולם לא נקרא כשמחוברים.
export function localKey(key, userId) {
  return userId ? `u:${userId}:${key}` : key;
}

async function currentUserId(client) {
  try {
    const { data } = await client.auth.getSession();
    return data.session?.user?.id || null;
  } catch { return null; }
}

// גרסאות עם client ניתן להזרקה — כדי שאפשר יהיה לבדוק את התנהגות הסנכרון
// (הצלחה / אין session / כשל בענן) בבדיקות אוטומטיות, בלי רשת אמיתית ובלי
// לגעת ב-Supabase עצמו. load()/save() למטה הן רק עטיפות דקות סביב אלה,
// עם ה-client האמיתי של האפליקציה.
//
// מרחב משותף (RBAC): כשיש מרחב משותף והמשתמש בו (owner או חבר פעיל), מפתחות משותפים (בית חדש, כספים, ליבה)
// נקראים ונכתבים מ-workspace_state לפי היכולות שלו, כך שיש עותק אחד לכולם. כל השאר, וכל מי שאין לו מרחב
// (RBAC עוד לא נפרס, owner בלי מרחב, לא מאושר), עובד בדיוק כמו קודם מול company_state. ראה lib/workspace.js.

// היעד של מפתח עבור המשתמש: טבלה, מפתח cache מקומי, וההרשאות שלו.
async function targetFor(client, key) {
  const userId = await currentUserId(client);
  if (!userId) return { userId, shared: false, canRead: true, canWrite: true, isOwner: true, cacheKey: localKey(key, null) };
  const access = await resolveAccess(client, { userId });
  // לא הצלחנו לברר הרשאות (רשת/שרת) ואין הרשאה מאומתת שמורה: מפתח משותף לא "נופל" למצב אישי (company_state),
  // אחרת עריכה של שותף/ה נכתבת לשורה פרטית שאף אחד אחר לא רואה. טעינה נכשלת, ושמירה מדווחת כשגיאת סנכרון.
  if (access?.mode === "restricted" && access.reason === "unavailable" && isSharedKey(key)) {
    return { userId, unavailable: true, shared: false, canRead: false, canWrite: false, isOwner: false, cacheKey: null };
  }
  const route = routeForKey(access, key);
  // מפתח משותף נשמר ב-cache תחת המרחב, כך שמרחב משותף ומרחב אישי לעולם לא חולקים ערך מקומי.
  const cacheKey = route.shared ? localKey(`ws:${route.workspaceId}:${key}`, userId) : localKey(key, userId);
  return { userId, isOwner: true, ...route, cacheKey };
}

// הגנה מפני איבוד עדכונים בין עורכים במקביל: blob אחד לכל מפתח, אז כותבים רק אם השורה לא השתנתה מאז שקראנו
// (השוואת updated_at, ש-trigger בשרת מעדכן בכל כתיבה). כתיבה שנדחתה מחזירה reason:"conflict" ולא דורסת כלום.
const versions = new WeakMap(); // client -> Map(workspace|key -> { at, json })
const queues = new WeakMap();   // client -> Map(workspace|key -> Promise): שמירות של אותו מפתח רצות בזו אחר זו
const mapOf = (registry, client) => { let m = registry.get(client); if (!m) { m = new Map(); registry.set(client, m); } return m; };
const idOf = (t, key) => `${t.workspaceId}|${key}`;
const isDuplicate = e => e?.code === "23505" || /duplicate key/i.test(e?.message || "");
export const CONFLICT_MESSAGE = "מישהו אחר עדכן את הנתונים בזמן שעבדת. הנתונים רועננו, ושינוי שלא נשמר לא נשמר. נסו שוב.";

// הגרסה האחרונה שסונכרנה נשמרת גם במכשיר (לצד ה-cache), כדי שאחרי סגירת האפליקציה באמצע שמירה (נפוץ במובייל)
// נדע אילו שינויים מקומיים עוד לא הגיעו לענן - ולא נדרוס אותם בטעינה הבאה - ונוכל למזג אותם מול base נכון.
const syncedKey = t => `${t.cacheKey}::synced`;
function remember(client, t, key, at, value, { persist = true } = {}) {
  if (at) {
    const json = JSON.stringify(value);
    mapOf(versions, client).set(idOf(t, key), { at, json });
    if (persist) saveLocal(syncedKey(t), { at, json });
  } else {
    mapOf(versions, client).delete(idOf(t, key));
    try { window.localStorage.removeItem(syncedKey(t)); } catch {}
  }
}
function restoreSynced(client, t, key) {
  const m = loadLocal(syncedKey(t));
  if (m?.at && typeof m.json === "string" && !mapOf(versions, client).has(idOf(t, key))) mapOf(versions, client).set(idOf(t, key), { at: m.at, json: m.json });
}

async function readSharedRow(client, t, key) {
  const { data, error } = await client.from("workspace_state").select("data, updated_at")
    .eq("workspace_id", t.workspaceId).eq("company_key", key).maybeSingle();
  if (error) throw error;
  return data;
}

// יוצרת שורה חדשה בלבד (insert): לעולם לא דורסת שורה קיימת, כמו "on conflict do nothing" ב-020_copy_shared_state.sql.
async function createSharedRow(client, t, key, value) {
  const { data, error } = await client.from("workspace_state")
    .insert({ workspace_id: t.workspaceId, company_key: key, data: value, updated_at: new Date().toISOString() })
    .select("updated_at").maybeSingle();
  if (error) return { ok: false, duplicate: isDuplicate(error) };
  remember(client, t, key, data?.updated_at, value);
  return { ok: true };
}

async function loadShared(client, t, key, cached, meta) {
  const row = await readSharedRow(client, t, key);
  if (row?.data) {
    // שינויים מקומיים שלא הגיעו לענן (cache שונה מהגרסה האחרונה שסונכרנה): לא דורסים אותם. מחזירים אותם כ-pending,
    // ו-useStore עם merge ממזג אותם מעל הענן ושומר. בלי זה, פריט שנוסף רגע לפני שהאפליקציה נסגרה "נעלם".
    const prev = loadLocal(syncedKey(t));
    const rowJson = JSON.stringify(row.data);
    const cachedJson = cached == null ? null : JSON.stringify(cached);
    const pending = cachedJson && typeof prev?.json === "string" && cachedJson !== prev.json && cachedJson !== rowJson
      ? { base: JSON.parse(prev.json), mine: cached } : null;
    if (!pending) saveLocal(t.cacheKey, row.data);
    // כל עוד יש שינוי מקומי שלא מוזג, ה-base השמור במכשיר נשאר כמו שהוא (גם אם מסך אחר, כמו המנכ"ל, טוען את המפתח בלי למזג).
    remember(client, t, key, row.updated_at, row.data, { persist: !pending });
    return { value: row.data, ...(pending ? { pending } : {}), ...meta };
  }
  mapOf(versions, client).delete(idOf(t, key));
  // אין עדיין שורה במרחב. כדי לא לאבד נתונים, ה-owner מזריע אותה מהמצב הקיים שלו (company_state, ואז cache ישן),
  // ורק אם השורה ריקה: לעולם לא דורסים שורה קיימת. חבר רגיל מזריע רק מה-cache של המרחב.
  let seed = cached;
  if (seed == null && t.isOwner) {
    const own = await client.from("company_state").select("data").eq("user_id", t.userId).eq("company_key", key).maybeSingle();
    if (own.error) throw own.error;
    seed = own.data?.data ?? loadLocal(localKey(key, t.userId));
  }
  if (seed == null) return { value: null, ...meta };
  if (t.canWrite) {
    const created = await createSharedRow(client, t, key, seed);
    if (!created.ok && created.duplicate) { // מישהו יצר במקביל: המצב שלו הוא האמת
      const other = await readSharedRow(client, t, key);
      if (other?.data) { saveLocal(t.cacheKey, other.data); remember(client, t, key, other.updated_at, other.data); return { value: other.data, ...meta }; }
    }
    if (created.ok) saveLocal(t.cacheKey, seed);
  }
  return { value: seed, ...meta };
}

/** כמו loadWithClient, וגם מחזירה מה מותר: { value, canRead, canWrite, shared }. */
export async function loadStateWithClient(client, key) {
  const t = await targetFor(client, key);
  if (t.unavailable) throw new Error("לא ניתן לאמת הרשאות כרגע");
  const meta = { canRead: t.canRead, canWrite: t.canWrite, shared: t.shared };
  if (!t.canRead) return { value: null, ...meta }; // אין יכולת קריאה: לא פונים לרשת, לא מציגים cache
  const cached = loadLocal(t.cacheKey);
  if (!t.userId) return { value: cached, ...meta }; // אין משתמש מחובר — עובדים מקומית בלבד

  try {
    if (t.shared) return await loadShared(client, t, key, cached, meta);
    const { data, error } = await client
      .from("company_state")
      .select("data")
      .eq("user_id", t.userId)
      .eq("company_key", key)
      .maybeSingle();
    if (error) throw error;

    if (data?.data) {
      saveLocal(t.cacheKey, data.data);
      return { value: data.data, ...meta };
    }
    // אין עדיין שורה בענן — אם יש נתון מקומי, נעלה אותו כדי לא לאבד אותו
    if (cached) await saveWithClient(client, key, cached);
    return { value: cached, ...meta };
  } catch {
    // אין רשת / שגיאה זמנית — נופלים לעותק המקומי. במפתח משותף משחזרים גם את הגרסה האחרונה שסונכרנה, כדי שהשמירה
    // הבאה תהיה עדכון רגיל (או התנגשות עם base נכון למיזוג) ולא ניסיון ליצור שורה מחדש.
    if (t.shared) restoreSynced(client, t, key);
    return { value: cached, ...meta };
  }
}

export async function loadWithClient(client, key) {
  return (await loadStateWithClient(client, key)).value;
}

async function saveShared(client, t, key, value) {
  const id = idOf(t, key);
  const known = mapOf(versions, client).get(id);
  const json = JSON.stringify(value);
  if (known && known.json === json) return { synced: true }; // לא השתנה מאז הקריאה/השמירה האחרונה: אין מה לכתוב (וגם לא ליצור התנגשות מיותרת)
  if (known?.at) {
    const { data, error } = await client.from("workspace_state")
      .update({ data: value, updated_at: new Date().toISOString() })
      .eq("workspace_id", t.workspaceId).eq("company_key", key).eq("updated_at", known.at)
      .select("updated_at");
    if (error) throw error;
    if (!data?.length) return { synced: false, reason: "conflict", message: CONFLICT_MESSAGE };
    remember(client, t, key, data[0].updated_at, value);
    return { synced: true };
  }
  // עוד לא ידוע שיש שורה: יוצרים. אם כבר קיימת (מישהו יצר קודם) זו התנגשות ולא דריסה.
  const created = await createSharedRow(client, t, key, value);
  if (created.ok) return { synced: true };
  if (created.duplicate) return { synced: false, reason: "conflict", message: CONFLICT_MESSAGE };
  throw new Error("שמירה למרחב המשותף נכשלה");
}

// מחזירה תמיד תוצאה מפורשת (לעולם לא throw): { synced: true } כשהעלאה
// לענן הצליחה, { synced: false, reason: "no-session" } כשעובדים בלי
// התחברות (מצב מקומי לגיטימי, לא שגיאה), { synced: false, reason: "read-only" } כשאין למשתמש
// יכולת כתיבה למפתח (לא נכתב כלום, לא מקומית ולא בענן), { synced: false, reason: "conflict" } כשמישהו אחר
// עדכן מפתח משותף מאז הקריאה (לא נדרס כלום), או
// { synced: false, reason: "cloud-error", message } כשהייתה התחברות אבל
// ההעלאה לענן נכשלה בפועל — במקרה הזה הנתון עדיין נשמר מקומית קודם לכן.
export async function saveWithClient(client, key, value) {
  const t = await targetFor(client, key); // קורא session מקומי בלבד, בלי רשת (ובמצב משותף גם בירור מרחב, במטמון)
  if (t.unavailable) return { synced: false, reason: "cloud-error", message: "לא ניתן לאמת הרשאות כרגע. השינוי עוד לא נשמר בענן" };
  if (!t.canWrite) return { synced: false, reason: "read-only" };
  saveLocal(t.cacheKey, value); // תמיד קודם שומרים מקומית, בלי תלות בתוצאת הענן
  if (!t.userId) return { synced: false, reason: "no-session" };
  try {
    if (t.shared) {
      const q = mapOf(queues, client), id = idOf(t, key);
      const run = (q.get(id) || Promise.resolve()).then(() => saveShared(client, t, key, value));
      q.set(id, run.catch(() => {}));
      return await run;
    }
    const { error } = await client.from("company_state").upsert({
      user_id: t.userId,
      company_key: key,
      data: value,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    return { synced: true };
  } catch (err) {
    return { synced: false, reason: "cloud-error", message: err?.message || "הסנכרון לענן נכשל" };
  }
}

// שינוי שמישהו אחר שמר במרחב המשותף: { base, theirs } - base = הגרסה האחרונה שסונכרנה אצלנו (אפשר null), theirs = העדכנית
// בענן. force=true אחרי התנגשות (תמיד מחזירה את העדכנית); אחרת מחזירה null כשאין חדש (השוואת updated_at בלבד).
// לא נוגעת בנתון המקומי: המיזוג נעשה אצל הקורא. null גם כשאין מרחב משותף, אין משתמש, או הקריאה נכשלה.
export async function fetchRemoteChangeWithClient(client, key, force = false) {
  try {
    const t = await targetFor(client, key);
    if (!t.shared || !t.userId || !t.canRead) return null;
    const known = mapOf(versions, client).get(idOf(t, key));
    const row = await readSharedRow(client, t, key);
    if (!row?.data) return null;
    if (!force && known?.at === row.updated_at) return null;
    const base = known ? JSON.parse(known.json) : null;
    remember(client, t, key, row.updated_at, row.data);
    return { base, theirs: row.data };
  } catch { return null; }
}

export async function load(key) { return loadWithClient(supabase, key); }
export async function loadState(key) { return loadStateWithClient(supabase, key); }
export async function save(key, value) { return saveWithClient(supabase, key, value); }
export async function fetchRemoteChange(key, force) { return fetchRemoteChangeWithClient(supabase, key, force); }

export const cp = o => JSON.parse(JSON.stringify(o));

// options.merge(base, mine, theirs): מיזוג תלת-כיווני למפתח משותף. כשמוגדר, התנגשות לא זורקת את השינוי המקומי אלא
// ממזגת אותו מעל הגרסה העדכנית ושומרת שוב (עד 3 ניסיונות, ואז ההתנהגות הרגילה). options.refreshMs: בדיקת עדכון
// מרחוק כל כך הרבה זמן, וגם כשחוזרים לאפליקציה, כדי לראות מיד מה ששותף/ה אחר/ת שמר/ה. בלי options - בדיוק כמו קודם.
export function useStore(key, initial, options) {
  const mergeRef = useRef(options?.merge);
  mergeRef.current = options?.merge;
  const conflictTries = useRef(0);
  const refreshMs = options?.refreshMs || 0;
  const [data, setData] = useState(null);
  const [status, setStatus] = useState("loading"); // מצב טעינה ראשוני: loading | ready | error
  const [error, setError] = useState("");
  // מצב סנכרון בפועל של השמירה האחרונה: idle | syncing | synced | local | sync-error
  const [sync, setSync] = useState("idle");
  const syncRef = useRef("idle");
  syncRef.current = sync;
  const [syncError, setSyncError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [retryToken, setRetryToken] = useState(0);
  // הרשאות המפתח (RBAC). ברירת המחדל היא כמו היום: קריאה וכתיבה. readOnly = אין יכולת כתיבה, denied = אין גם קריאה.
  const [perm, setPerm] = useState({ readOnly: false, denied: false, shared: false });
  const readOnlyRef = useRef(false);

  useEffect(() => {
    let active = true;
    setStatus("loading");
    setError("");
    loadState(key).then(({ value, canRead, canWrite, shared, pending }) => {
      if (!active) return;
      readOnlyRef.current = !canWrite; // לפני setData, כדי שאף כתיבה לא תעבור בין הטעינה להצגה
      setPerm({ readOnly: !canWrite, denied: !canRead, shared });
      // שינויים מקומיים שלא הגיעו לענן (ראו loadShared): ממזגים מעל הגרסה מהענן, וה-effect של השמירה ישלח את התוצאה.
      const v = pending && value && canWrite && mergeRef.current ? mergeRef.current(pending.base, pending.mine, value) : value;
      setData(v ?? cp(initial));
      setStatus("ready");
    }).catch(() => {
      if (active) { setError("לא ניתן לטעון מהענן. בדקו חיבור והתחברות ונסו שוב"); setStatus("error"); }
    });
    return () => { active = false; };
  }, [key, generation]); // eslint-disable-line

  useEffect(() => {
    if (!data) return;
    if (readOnlyRef.current) { setSync("read-only"); setSyncError(""); return; } // אין יכולת כתיבה: לא מנסים לשמור בכלל
    let active = true;
    setSync("syncing");
    save(key, data).then(async result => {
      if (result.reason === "conflict" && mergeRef.current && conflictTries.current < 3) {
        conflictTries.current += 1;
        const change = await fetchRemoteChange(key, true);
        if (change) { setData(cur => (cur ? mergeRef.current(change.base, cur, change.theirs) : cur)); return; }
      }
      if (result.synced) conflictTries.current = 0;
      if (result.reason === "conflict") {
        // מישהו אחר עדכן במקביל: לא דורסים. טוענים מחדש את הגרסה העדכנית ומודיעים (AccessGate מציג את ההודעה).
        // גם אם ה-effect כבר הוחלף בינתיים, הטעינה מחדש נדרשת כדי שהמסך לא יציג גרסה שלא נשמרה.
        if (active) { setSync("conflict"); setSyncError(result.message || ""); }
        if (typeof window !== "undefined") try { window.dispatchEvent(new CustomEvent("hq:save-conflict", { detail: { key, message: result.message } })); } catch {}
        setGeneration(v => v + 1);
        return;
      }
      if (!active) return;
      if (result.synced) { setSync("synced"); setSyncError(""); }
      else if (result.reason === "no-session") { setSync("local"); setSyncError(""); }
      else { setSync("sync-error"); setSyncError(result.message || "הסנכרון לענן נכשל. הנתונים נשמרו במכשיר זה"); }
    });
    return () => { active = false; };
  }, [key, data, retryToken]); // eslint-disable-line

  // משיכת שינויים מהענן בלי לדרוס שינוי מקומי שעוד לא נשמר: אם אין שינוי מקומי מאמצים את הענן, אחרת ממזגים מעליו.
  // force=true (רענון ידני) מושך גם כשה-updated_at לא השתנה מבחינתנו.
  const pull = useCallback(async (force, isStopped = () => false) => {
    const change = await fetchRemoteChange(key, force);
    if (!change || isStopped()) return;
    setData(cur => {
      if (!cur) return cur;
      if (readOnlyRef.current || !mergeRef.current || JSON.stringify(cur) === JSON.stringify(change.base)) return change.theirs;
      return mergeRef.current(change.base, cur, change.theirs);
    });
  }, [key]);

  useEffect(() => {
    if (!refreshMs || status !== "ready" || typeof document === "undefined") return undefined;
    let stop = false;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      // שמירה שנכשלה (רשת במובייל, אפליקציה שנסגרה באמצע) מנסה שוב לבד - לא מחכים שמישהו ילחץ "ניסיון חוזר".
      if (syncRef.current === "sync-error" || syncRef.current === "conflict") setRetryToken(v => v + 1);
      pull(false, () => stop);
    };
    const onShow = () => { if (document.visibilityState === "visible") tick(); };
    const timer = setInterval(tick, refreshMs);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    window.addEventListener("online", onShow);
    return () => { stop = true; clearInterval(timer); document.removeEventListener("visibilitychange", onShow); window.removeEventListener("focus", onShow); window.removeEventListener("online", onShow); };
  }, [key, status, refreshMs, pull]); // eslint-disable-line

  // ב-readOnly כל שינוי מתעלם: הנתון לא משתנה, לא נשמר מקומית ולא נשלח לענן.
  const setDataGuarded = useCallback(v => { if (!readOnlyRef.current) setData(v); }, []);
  const upd = useCallback((path, v) => readOnlyRef.current ? undefined : setData(prev => {
    const n = cp(prev); const ks = path.split(".");
    ks.slice(0, -1).reduce((o, k) => o[k], n)[ks[ks.length - 1]] = v; return n;
  }), []);
  return {
    data, setData: setDataGuarded, upd, ready: !!data, readOnly: perm.readOnly, denied: perm.denied, shared: perm.shared, status, error,
    sync, syncError, retrySync: () => setRetryToken(v => v + 1),
    // רענון ידני: עם merge ממזגים מעל הענן (לא דורסים שמירה שבדרך); בלי merge - טעינה מחדש כמו קודם.
    reload: () => (mergeRef.current && data ? pull(true) : setGeneration(v => v + 1)),
  };
}
