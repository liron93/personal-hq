"use client";
import { useState } from "react";
import { Moon } from "lucide-react";
import { SCENARIOS, OUTCOMES, MAX_OPTIONS, ensureEvening, isConfigured, setScenarioOptions, nightFor, choosePlan, clearPlan, closeNight, pendingClose, scenarioLabel, outcomeLabel } from "../evening.mjs";
import css from "./health-v2.module.css";

const fmtDay = value => new Date(value + "T12:00").toLocaleDateString("he-IL", { weekday: "long" });

// הגדרת האפשרויות: לכל תרחיש עד שתיים, במילים של המשתמש. גם מצב הריק הראשון וגם "עריכת האפשרויות".
function OptionsSetup({ ev, onSave, onCancel, first }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(SCENARIOS.map(s => [s.id, Array.from({ length: MAX_OPTIONS }, (_, i) => ev.options[s.id][i]?.text || "")])));
  const set = (sid, i, v) => setDraft(d => ({ ...d, [sid]: d[sid].map((x, j) => (j === i ? v : x)) }));
  const any = SCENARIOS.some(s => draft[s.id].some(t => t.trim()));
  return <section className={css.card + " " + css.stack}>
    <p className={css.eyebrow}><Moon size={14} /> תוכנית ערב</p>
    <h3>{first ? "מה בדרך כלל עובד לך בערב?" : "עריכת האפשרויות"}</h3>
    <p className={css.subtle}>לכל מצב, עד שתי אפשרויות שאתה כבר יודע שמתאימות לך. בערב תבחר אחת מהן בלחיצה. אפשר למלא רק חלק מהמצבים.</p>
    {SCENARIOS.map(s => <div key={s.id} className={css.stack}>
      <strong>{s.label}</strong>
      {draft[s.id].map((t, i) => <input key={i} className={css.field} value={t} maxLength={120} onChange={e => set(s.id, i, e.target.value)}
        placeholder={i === 0 ? (s.id === "home" ? "למשל: ארוחת ערב רגילה ותה אחרי" : s.id === "out" ? "למשל: מנה עיקרית ומים" : s.id === "tired" ? "למשל: משהו פשוט מהמקרר ולישון" : "למשל: לאכול לפני ולבחור מנה אחת") : "אפשרות שנייה (לא חובה)"} />)}
    </div>)}
    <div className={css.onboardingActions}>
      {onCancel && <button className={css.secondary} onClick={onCancel}>ביטול</button>}
      <button className={css.primary} disabled={!any} onClick={() => onSave(draft)}>שמירת האפשרויות</button>
    </div>
  </section>;
}

function CloseRow({ night, onClose, title }) {
  const [reason, setReason] = useState("");
  return <div className={css.stack}>
    <p className={css.subtle}>{title}</p>
    <div className={css.choiceGrid}>{OUTCOMES.map(o => <button key={o.id} className={css.choice} onClick={() => onClose(night.date, o.id, reason)}>{o.label}</button>)}</div>
    <input className={css.field} value={reason} maxLength={120} onChange={e => setReason(e.target.value)} placeholder="מה קרה? (לא חובה)" />
  </div>;
}

export default function EveningPlan({ d, setD, today, makeId }) {
  const ev = ensureEvening(d.evening);
  const [editing, setEditing] = useState(false);
  const [scenario, setScenario] = useState(null);
  const [optionId, setOptionId] = useState(null);
  const [treat, setTreat] = useState("");
  const update = fn => setD(p => ({ ...p, evening: fn(ensureEvening(p.evening)) }));
  const saveOptions = draft => {
    update(cur => SCENARIOS.reduce((acc, s) => setScenarioOptions(acc, s.id, draft[s.id], makeId), cur));
    setEditing(false);
  };
  const close = (date, outcome, reason) => update(cur => closeNight(cur, { date, outcome, reason, now: new Date().toISOString() }));

  if (!isConfigured(ev) || editing) return <OptionsSetup ev={ev} first={!isConfigured(ev)} onSave={saveOptions} onCancel={editing ? () => setEditing(false) : null} />;

  const tonight = nightFor(ev, today);
  const earlier = pendingClose(ev, today);
  const options = scenario ? ev.options[scenario] : [];
  const confirm = () => { update(cur => choosePlan(cur, { date: today, scenario, optionId, treat, now: new Date().toISOString() })); setScenario(null); setOptionId(null); setTreat(""); };

  return <section className={css.card + " " + css.stack}>
    <div className={css.sectionHead}><p className={css.eyebrow}><Moon size={14} /> תוכנית ערב</p><button className={css.linkButton} onClick={() => setEditing(true)}>עריכת האפשרויות</button></div>
    {earlier && <CloseRow night={earlier} onClose={close} title={`איך היה ערב ${fmtDay(earlier.date)}? התוכנית הייתה: ${earlier.plan}`} />}
    {tonight ? <>
      <h3>התוכנית שלי להערב</h3>
      <p><strong>{tonight.plan}</strong> <span className={css.subtle}>· {scenarioLabel(tonight.scenario)}</span></p>
      {tonight.treat && <p className={css.subtle}>פינוק מתוכנן: {tonight.treat}</p>}
      {tonight.outcome
        ? <p className={css.subtle}>נסגר: {outcomeLabel(tonight.outcome)}{tonight.reason ? " · " + tonight.reason : ""}</p>
        : <>
          <CloseRow night={tonight} onClose={close} title="בסוף הערב, סגירה קצרה:" />
          <button className={css.linkButton} onClick={() => update(cur => clearPlan(cur, today))}>לבחור מחדש</button>
        </>}
    </> : <>
      <h3>איך נראה הערב?</h3>
      <div className={css.choiceGrid}>{SCENARIOS.map(s => <button key={s.id} aria-pressed={scenario === s.id} disabled={!ev.options[s.id].length}
        className={css.choice + " " + (scenario === s.id ? css.selected : "")} onClick={() => { setScenario(s.id); setOptionId(null); }}>{s.label}</button>)}</div>
      {scenario && <>
        <p className={css.subtle}>האפשרויות שהגדרת:</p>
        <div className={css.choiceGrid}>{options.map(o => <button key={o.id} aria-pressed={optionId === o.id}
          className={css.choice + " " + (optionId === o.id ? css.selected : "")} onClick={() => setOptionId(o.id)}>{o.text}</button>)}</div>
        <input className={css.field} value={treat} maxLength={120} onChange={e => setTreat(e.target.value)} placeholder="פינוק מתוכנן (לא חובה)" />
        <button className={css.primary} disabled={!optionId} onClick={confirm}>זו התוכנית שלי להערב</button>
      </>}
    </>}
  </section>;
}
