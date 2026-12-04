"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, Check, Compass, Plus, Target, Trash2, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { STORE_KEY, INIT } from "./model";
import {
  HORIZON, FOCUS_YEAR, BASELINE_YEAR, DOMAINS, LEVELS, STATUSES, REVIEW_KINDS, MAX_WEEKLY, WAITING,
  ensurePlan, upsertGoal, removeGoal, togglePrerequisite, childrenOf, goalsAt, periodOf, progressOf, dataGaps, riskReasons, atRiskGoals,
  weekKey, weekPriorities, setWeekPriorities, togglePriority, setDayFocus, toggleDayDone, monthOf, quarterOf,
  addDecision, decide, openDecisions, addReview, dueReviews, reviewPeriod, investableCash, nextAction,
  sampleGoals, hasSample, removeSample, domainLabel, levelLabel, statusLabel, reviewLabel,
} from "./plan.mjs";
import css from "./masloul.module.css";

const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 10));
const localISO = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const TABS = [["map", "מפה"], ["year", String(FOCUS_YEAR)], ["month", "חודש"], ["week", "שבוע"], ["decisions", "החלטות"], ["reviews", "סקירות"]];
const fmtMonth = m => new Date(m + "-15T12:00").toLocaleDateString("he-IL", { month: "long", year: "numeric" });
const fmtDate = d => new Date(d + "T12:00").toLocaleDateString("he-IL", { day: "numeric", month: "short" });

function Value({ goal }) {
  const p = progressOf(goal);
  if (p == null) return <span className={css.waiting}>{WAITING}</span>;
  return <span className={css.meter}><i style={{ width: p + "%" }} /><b>{p}%</b></span>;
}

function GoalCard({ goal, today, onEdit, onToggle, compact }) {
  const risks = riskReasons(goal, today);
  const gaps = dataGaps(goal);
  return <article className={css.goal + " " + (risks.length ? css.risky : "")}>
    <button className={css.goalMain} onClick={() => onEdit(goal)}>
      <span className={css.tags}><em className={css["d_" + goal.domain]}>{domainLabel(goal.domain)}</em><em>{periodOf(goal)}</em><em>{statusLabel(goal.status)}</em>{goal.sample && <em className={css.sampleTag}>דוגמה</em>}</span>
      <strong>{goal.outcome}</strong>
      {goal.metric && <small>{goal.metric}{goal.unit ? ` (${goal.unit})` : ""}{goal.target != null ? ` · יעד ${goal.target}` : ""}{goal.baseline != null ? ` · פתיחה ${goal.baseline}` : ""}</small>}
      <Value goal={goal} />
    </button>
    {!compact && risks.length > 0 && <ul className={css.reasons}>{risks.map(r => <li key={r}><AlertTriangle size={13} /> {r}</li>)}</ul>}
    {!compact && gaps.length > 0 && <p className={css.gaps}>חסר: {gaps.join(" · ")}</p>}
    {!compact && goal.prerequisites.length > 0 && <ul className={css.pre}>{goal.prerequisites.map(p => <li key={p.id}><button aria-pressed={p.done} onClick={() => onToggle(goal.id, p.id)}>{p.done ? <Check size={14} /> : <span />}{p.text}</button></li>)}</ul>}
  </article>;
}

function GoalForm({ initial, goals, onSave, onDelete, onClose }) {
  const [f, setF] = useState(() => ({ level: "year", year: FOCUS_YEAR, quarter: 1, month: `${FOCUS_YEAR}-01`, domain: "home", status: "not_started", ...initial,
    prerequisitesText: (initial?.prerequisites || []).map(p => p.text).join("\n") }));
  const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const parents = goals.filter(g => g.id !== f.id && LEVELS.findIndex(l => l.id === g.level) < LEVELS.findIndex(l => l.id === f.level));
  const save = e => {
    e.preventDefault();
    const prev = initial?.prerequisites || [];
    const prerequisites = f.prerequisitesText.split("\n").map(t => t.trim()).filter(Boolean).map((t, i) => ({ id: prev.find(p => p.text === t)?.id || `${f.id || "n"}-${uid()}`, text: t, done: prev.find(p => p.text === t)?.done || false }));
    onSave({ ...f, prerequisites });
  };
  const field = (label, k, props = {}) => <label className={css.field}><span>{label}</span><input value={f[k] ?? ""} onChange={e => set(k, e.target.value)} {...props} /></label>;
  return <div className={css.sheetBack} role="dialog" aria-modal="true" aria-label="עריכת יעד"><form className={css.sheet} onSubmit={save}>
    <div className={css.sheetHead}><h2>{f.id ? "עריכת יעד" : "יעד חדש"}</h2><button type="button" className={css.iconBtn} onClick={onClose} aria-label="סגירה"><X size={18} /></button></div>
    <label className={css.field}><span>תוצאה רצויה</span><input required value={f.outcome || ""} onChange={e => set("outcome", e.target.value)} placeholder="מה יהיה נכון כשהיעד הושג?" /></label>
    <div className={css.grid2}>
      <label className={css.field}><span>תחום</span><select value={f.domain} onChange={e => set("domain", e.target.value)}>{DOMAINS.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
      <label className={css.field}><span>רמה</span><select value={f.level} onChange={e => set("level", e.target.value)}>{LEVELS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
      {f.level !== "vision" && f.level !== "month" && <label className={css.field}><span>שנה</span><select value={f.year} onChange={e => set("year", Number(e.target.value))}>{HORIZON.map(y => <option key={y} value={y}>{y}</option>)}</select></label>}
      {f.level === "quarter" && <label className={css.field}><span>רבעון</span><select value={f.quarter} onChange={e => set("quarter", Number(e.target.value))}>{[1, 2, 3, 4].map(q => <option key={q} value={q}>Q{q}</option>)}</select></label>}
      {f.level === "month" && field("חודש", "month", { type: "month", min: `${HORIZON[0]}-01`, max: `${HORIZON[HORIZON.length - 1]}-12`, dir: "ltr" })}
      {parents.length > 0 && <label className={css.field}><span>שייך ליעד</span><select value={f.parentId || ""} onChange={e => set("parentId", e.target.value || null)}><option value="">ללא</option>{parents.map(g => <option key={g.id} value={g.id}>{levelLabel(g.level)}: {g.outcome}</option>)}</select></label>}
      {field("מדד", "metric", { placeholder: "איך יודעים שהתקדמנו?" })}
      {field("יחידה", "unit", { placeholder: "₪, ק״ג, אימונים…" })}
      {field(`ערך פתיחה (${BASELINE_YEAR}, לא חובה)`, "baseline", { inputMode: "decimal" })}
      {field("ערך יעד", "target", { inputMode: "decimal" })}
      {field("מצב נוכחי", "current", { inputMode: "decimal" })}
      {field("תאריך יעד", "dueDate", { type: "date", dir: "ltr" })}
      <label className={css.field}><span>מצב</span><select value={f.status} onChange={e => set("status", e.target.value)}>{STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      {field("בעלים", "owner", { placeholder: "מי אחראי" })}
    </div>
    <label className={css.field}><span>תנאים מקדימים (שורה לכל תנאי)</span><textarea rows={3} value={f.prerequisitesText} onChange={e => set("prerequisitesText", e.target.value)} /></label>
    <label className={css.field}><span>סיכון ידוע</span><input value={f.risk || ""} onChange={e => set("risk", e.target.value)} placeholder="מה עלול להפיל את זה?" /></label>
    <label className={css.field}><span>הערות</span><textarea rows={2} value={f.notes || ""} onChange={e => set("notes", e.target.value)} /></label>
    <p className={css.hint}>שדה שלא ממלאים נשאר ריק ומוצג כ"{WAITING}". המערכת לא משלימה מספרים בעצמה.</p>
    <div className={css.actions}>
      {f.id && <button type="button" className={css.danger} onClick={() => onDelete(f.id)}><Trash2 size={15} /> מחיקה</button>}
      <button type="button" className={css.ghost} onClick={onClose}>ביטול</button>
      <button className={css.primary}>שמירה</button>
    </div>
  </form></div>;
}

function Brief({ s, today, onEdit }) {
  const next = nextAction(s, today);
  const risks = atRiskGoals(s, today);
  const cash = investableCash(null);
  return <section className={css.brief}>
    <div className={css.briefMain}>
      <p className={css.eyebrow}><Compass size={14} /> הפעולה הבאה</p>
      <h2>{next.text}</h2>
      <p className={css.why}>{next.why}</p>
    </div>
    <div className={css.briefSide}>
      <div><span>מסכן את המסלול</span><b className={risks.length ? css.warn : ""}>{risks.length}</b></div>
      <div><span>כסף פנוי להשקעה</span><b className={css.waitingSmall}>{cash.status === "ready" ? cash.value.toLocaleString("he-IL") + " ₪" : WAITING}</b><small>מקור: כלכלה (שבתאי) בלבד</small></div>
    </div>
    {risks.length > 0 && <ul className={css.riskList}>{risks.slice(0, 3).map(({ goal, reasons }) => <li key={goal.id}><button onClick={() => onEdit(goal)}><AlertTriangle size={14} /><strong>{goal.outcome}</strong><span>{reasons[0]}</span></button></li>)}</ul>}
  </section>;
}

function MapView({ s, today, onEdit, onToggle, onAdd }) {
  const vision = goalsAt(s, "vision");
  return <div className={css.stack}>
    <div className={css.timeline} role="list">{HORIZON.map(y => {
      const goals = goalsAt(s, "year", y);
      const risky = goals.filter(g => riskReasons(g, today).length).length;
      return <div role="listitem" key={y} className={css.yearCol + " " + (y === FOCUS_YEAR ? css.focusYear : "")}>
        <header><b>{y}</b>{y === FOCUS_YEAR && <small>שנת היעד הראשונה</small>}</header>
        <span>{goals.length ? `${goals.length} יעדים` : "אין יעדים"}{risky ? ` · ${risky} בסיכון` : ""}</span>
        <ul>{goals.slice(0, 3).map(g => <li key={g.id}><button onClick={() => onEdit(g)}>{g.outcome}</button></li>)}</ul>
        <button className={css.addMini} onClick={() => onAdd({ level: "year", year: y })}><Plus size={13} /> יעד</button>
      </div>;
    })}</div>
    <p className={css.hint}>{BASELINE_YEAR} היא נקודת הפתיחה בלבד: ערכי פתיחה נרשמים בתוך כל יעד.</p>
    <section className={css.panel}>
      <div className={css.panelHead}><h3>החזון ל-{HORIZON[HORIZON.length - 1]}</h3><button className={css.ghost} onClick={() => onAdd({ level: "vision" })}><Plus size={14} /> חזון</button></div>
      {vision.length ? vision.map(g => <div key={g.id} className={css.stack}><GoalCard goal={g} today={today} onEdit={onEdit} onToggle={onToggle} />
        {childrenOf(s, g.id).length > 0 && <div className={css.children}>{childrenOf(s, g.id).map(c => <GoalCard key={c.id} goal={c} today={today} onEdit={onEdit} onToggle={onToggle} compact />)}</div>}</div>)
        : <p className={css.empty}>עוד אין חזון. מה צריך להיות נכון ב-{HORIZON[HORIZON.length - 1]}, בבית, בכסף, בקריירה ובבריאות?</p>}
    </section>
  </div>;
}

function YearView({ s, today, onEdit, onToggle, onAdd }) {
  const year = goalsAt(s, "year", FOCUS_YEAR);
  return <div className={css.stack}>
    <section className={css.panel}>
      <div className={css.panelHead}><h3>יעדי {FOCUS_YEAR}</h3><button className={css.primary} onClick={() => onAdd({ level: "year", year: FOCUS_YEAR })}><Plus size={14} /> יעד ל-{FOCUS_YEAR}</button></div>
      {year.length ? <div className={css.cards}>{year.map(g => <GoalCard key={g.id} goal={g} today={today} onEdit={onEdit} onToggle={onToggle} />)}</div> : <p className={css.empty}>התחילו מיעד אחד ל-{FOCUS_YEAR}. תוצאה ברורה, מדד, ותאריך.</p>}
    </section>
    <div className={css.quarters}>{[1, 2, 3, 4].map(q => {
      const goals = goalsAt(s, "quarter", `${FOCUS_YEAR}-Q${q}`);
      return <section key={q} className={css.panel}>
        <div className={css.panelHead}><h3>Q{q}</h3><button className={css.addMini} onClick={() => onAdd({ level: "quarter", year: FOCUS_YEAR, quarter: q })}><Plus size={13} /></button></div>
        {goals.length ? goals.map(g => <GoalCard key={g.id} goal={g} today={today} onEdit={onEdit} onToggle={onToggle} compact />) : <p className={css.emptySmall}>ריק</p>}
      </section>;
    })}</div>
  </div>;
}

function MonthView({ s, today, onEdit, onToggle, onAdd }) {
  const defaultMonth = HORIZON.includes(Number(today.slice(0, 4))) ? monthOf(today) : `${FOCUS_YEAR}-01`;
  const [month, setMonth] = useState(defaultMonth);
  const goals = goalsAt(s, "month", month);
  const quarter = goalsAt(s, "quarter", `${month.slice(0, 4)}-Q${quarterOf(month + "-01")}`);
  return <div className={css.stack}>
    <div className={css.panelHead}><input className={css.monthPick} type="month" dir="ltr" min={`${HORIZON[0]}-01`} max={`${HORIZON[HORIZON.length - 1]}-12`} value={month} onChange={e => e.target.value && setMonth(e.target.value)} /><button className={css.primary} onClick={() => onAdd({ level: "month", month })}><Plus size={14} /> יעד לחודש</button></div>
    <section className={css.panel}><h3>{fmtMonth(month)}</h3>
      {goals.length ? <div className={css.cards}>{goals.map(g => <GoalCard key={g.id} goal={g} today={today} onEdit={onEdit} onToggle={onToggle} />)}</div> : <p className={css.empty}>אין יעדים לחודש הזה.</p>}
    </section>
    {quarter.length > 0 && <section className={css.panel}><h3>ברבעון הזה</h3>{quarter.map(g => <GoalCard key={g.id} goal={g} today={today} onEdit={onEdit} onToggle={onToggle} compact />)}</section>}
  </div>;
}

function WeekView({ s, setS, today }) {
  const wk = weekKey(today);
  const current = weekPriorities(s, wk);
  const goals = ensurePlan(s).goals.filter(g => g.level !== "vision" && g.status !== "done");
  const [draft, setDraft] = useState(() => Array.from({ length: MAX_WEEKLY }, (_, i) => ({ text: current[i]?.text || "", goalId: current[i]?.goalId || "" })));
  const [editing, setEditing] = useState(!current.length);
  const day = s.days[today];
  const [focus, setFocus] = useState(day?.focus || "");
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(wk + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
  const save = () => { setS(p => setWeekPriorities(p, wk, draft.map(x => ({ text: x.text, goalId: x.goalId || null })), uid)); setEditing(false); };
  return <div className={css.stack}>
    <section className={css.panel}>
      <div className={css.panelHead}><h3>3 העדיפויות לשבוע של {fmtDate(wk)}</h3>{!editing && <button className={css.ghost} onClick={() => setEditing(true)}>עריכה</button>}</div>
      {editing ? <div className={css.stack}>
        {draft.map((x, i) => <div key={i} className={css.grid2}>
          <input className={css.input} value={x.text} maxLength={140} placeholder={`עדיפות ${i + 1}`} onChange={e => setDraft(d => d.map((y, j) => (j === i ? { ...y, text: e.target.value } : y)))} />
          <select className={css.input} value={x.goalId} onChange={e => setDraft(d => d.map((y, j) => (j === i ? { ...y, goalId: e.target.value } : y)))}><option value="">לא מקושר ליעד</option>{goals.map(g => <option key={g.id} value={g.id}>{g.outcome}</option>)}</select>
        </div>)}
        <div className={css.actions}>{current.length > 0 && <button className={css.ghost} onClick={() => setEditing(false)}>ביטול</button>}<button className={css.primary} onClick={save}>שמירת השבוע</button></div>
      </div> : <ul className={css.priorities}>{current.map(p => <li key={p.id}><button aria-pressed={p.done} onClick={() => setS(st => togglePriority(st, wk, p.id))}>{p.done ? <Check size={15} /> : <span />}<strong>{p.text}</strong>{p.goalId && <small>{goals.find(g => g.id === p.goalId)?.outcome}</small>}</button></li>)}</ul>}
    </section>
    <section className={css.panel}>
      <h3>הפוקוס של היום</h3>
      {day?.focus ? <button className={css.focusDone} aria-pressed={!!day.done} onClick={() => setS(st => toggleDayDone(st, today))}>{day.done ? <Check size={16} /> : <Target size={16} />}<strong>{day.focus}</strong></button> : null}
      <div className={css.grid2}><input className={css.input} value={focus} maxLength={140} placeholder="דבר אחד שיקדם היום את המסלול" onChange={e => setFocus(e.target.value)} /><button className={css.primary} onClick={() => setS(st => setDayFocus(st, today, focus))}>{day?.focus ? "עדכון" : "קביעת פוקוס"}</button></div>
    </section>
    <div className={css.weekStrip}>{days.map(d => <div key={d} className={d === today ? css.todayCell : ""}><span>{new Date(d + "T12:00").toLocaleDateString("he-IL", { weekday: "short" })}</span><b>{fmtDate(d)}</b><small>{s.days[d]?.focus || "—"}</small></div>)}</div>
  </div>;
}

function DecisionsView({ s, setS }) {
  const [f, setF] = useState({ question: "", options: "", due: "" });
  const [answers, setAnswers] = useState({});
  const open = openDecisions(s);
  const done = ensurePlan(s).decisions.filter(d => d.decision);
  return <div className={css.stack}>
    <section className={css.panel}><h3>החלטה חדשה</h3>
      <div className={css.stack}>
        <input className={css.input} value={f.question} placeholder="מה צריך להחליט?" onChange={e => setF({ ...f, question: e.target.value })} />
        <input className={css.input} value={f.options} placeholder="האפשרויות (לא חובה)" onChange={e => setF({ ...f, options: e.target.value })} />
        <div className={css.grid2}><input className={css.input} type="date" dir="ltr" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /><button className={css.primary} disabled={!f.question.trim()} onClick={() => { setS(st => addDecision(st, f, uid())); setF({ question: "", options: "", due: "" }); }}>הוספה</button></div>
      </div>
    </section>
    <section className={css.panel}><h3>ממתינות להחלטה</h3>
      {open.length ? open.map(d => <article key={d.id} className={css.decision}><strong>{d.question}</strong>{d.options && <small>{d.options}</small>}{d.due && <small>עד {fmtDate(d.due)}</small>}
        <div className={css.grid2}><input className={css.input} value={answers[d.id] || ""} placeholder="מה הוחלט?" onChange={e => setAnswers(a => ({ ...a, [d.id]: e.target.value }))} /><button className={css.ghost} disabled={!answers[d.id]?.trim()} onClick={() => setS(st => decide(st, d.id, answers[d.id], new Date().toISOString()))}>החלטתי</button></div>
      </article>) : <p className={css.empty}>אין החלטות פתוחות.</p>}
    </section>
    {done.length > 0 && <section className={css.panel}><h3>הוחלט</h3>{done.map(d => <p key={d.id} className={css.decided}><strong>{d.question}</strong> → {d.decision}</p>)}</section>}
  </div>;
}

function ReviewsView({ s, setS, today }) {
  const due = dueReviews(s, today);
  const [kind, setKind] = useState(due[0] || "week");
  const [f, setF] = useState({ wins: "", misses: "", next: "" });
  const past = [...ensurePlan(s).reviews].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return <div className={css.stack}>
    <div className={css.segment}>{REVIEW_KINDS.map(r => <button key={r.id} aria-pressed={kind === r.id} className={kind === r.id ? css.segOn : ""} onClick={() => setKind(r.id)}>{r.label}{due.includes(r.id) && <i className={css.dot} />}</button>)}</div>
    <section className={css.panel}><h3>{reviewLabel(kind)} · {reviewPeriod(kind, today)}</h3>
      <div className={css.stack}>
        <label className={css.field}><span>מה התקדם</span><textarea rows={2} value={f.wins} onChange={e => setF({ ...f, wins: e.target.value })} /></label>
        <label className={css.field}><span>מה נתקע ולמה</span><textarea rows={2} value={f.misses} onChange={e => setF({ ...f, misses: e.target.value })} /></label>
        <label className={css.field}><span>מה משנים לתקופה הבאה</span><textarea rows={2} value={f.next} onChange={e => setF({ ...f, next: e.target.value })} /></label>
        <button className={css.primary} onClick={() => { setS(st => addReview(st, { kind, ...f }, today, new Date().toISOString(), uid())); setF({ wins: "", misses: "", next: "" }); }}>שמירת הסקירה</button>
      </div>
    </section>
    {past.length > 0 && <section className={css.panel}><h3>סקירות קודמות</h3>{past.map(r => <article key={r.id} className={css.decision}><strong>{reviewLabel(r.kind)} · {r.period}</strong>{r.wins && <small>התקדם: {r.wins}</small>}{r.misses && <small>נתקע: {r.misses}</small>}{r.next && <small>משנים: {r.next}</small>}</article>)}</section>}
  </div>;
}

export default function Masloul() {
  const { data, setData, ready } = useStore(STORE_KEY, INIT);
  const [tab, setTab] = useState("map");
  const [editing, setEditing] = useState(null);
  const today = localISO();
  const s = useMemo(() => ensurePlan(data), [data]);
  if (!ready) return <p className={css.loading}>טוען את המסלול…</p>;
  const setS = fn => setData(p => fn(ensurePlan(p)));
  const onEdit = goal => setEditing(goal);
  const onAdd = preset => setEditing({ ...preset });
  const onToggle = (gid, pid) => setS(st => togglePrerequisite(st, gid, pid));
  const view = { map: MapView, year: YearView, month: MonthView }[tab];
  const empty = !s.goals.length;
  return <div className={css.root} dir="rtl">
    <Brief s={s} today={today} onEdit={onEdit} />
    {empty && <section className={css.panel + " " + css.onboard}>
      <h3>המסלול ריק</h3>
      <p>מתחילים מיעד אחד ל-{FOCUS_YEAR}: תוצאה, מדד ותאריך. כל השאר יתפרק ממנו לרבעון, חודש ושבוע.</p>
      <div className={css.actions}><button className={css.primary} onClick={() => onAdd({ level: "year", year: FOCUS_YEAR })}><Plus size={14} /> יעד ראשון ל-{FOCUS_YEAR}</button><button className={css.ghost} onClick={() => setS(st => ({ ...st, goals: [...st.goals, ...sampleGoals(uid)] }))}>הצגת נתוני דוגמה</button></div>
    </section>}
    {hasSample(s) && <p className={css.sampleBar}>מוצגים נתוני דוגמה (מסומנים "דוגמה"), לא נתונים שלך. <button onClick={() => setS(removeSample)}>הסרת הדוגמה</button></p>}
    <nav className={css.tabs} aria-label="תצוגות המסלול">{TABS.map(([id, label]) => <button key={id} aria-current={tab === id ? "page" : undefined} className={tab === id ? css.tabOn : ""} onClick={() => setTab(id)}>{label}</button>)}</nav>
    {view ? (() => { const V = view; return <V s={s} today={today} onEdit={onEdit} onToggle={onToggle} onAdd={onAdd} />; })()
      : tab === "week" ? <WeekView s={s} setS={setS} today={today} />
      : tab === "decisions" ? <DecisionsView s={s} setS={setS} />
      : <ReviewsView s={s} setS={setS} today={today} />}
    {editing && <GoalForm initial={editing} goals={s.goals} onClose={() => setEditing(null)}
      onSave={f => { setS(st => upsertGoal(st, f, f.id || uid())); setEditing(null); }}
      onDelete={id => { setS(st => removeGoal(st, id)); setEditing(null); }} />}
  </div>;
}
