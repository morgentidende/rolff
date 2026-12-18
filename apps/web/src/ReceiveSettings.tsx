import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { strings, type Lang } from "./i18n";
import { supabase } from "./supabase";
import { detectTimezone } from "./timezones";
import { daysToWindows, mergeWindows, windowIssues, windowsToDays, type DayState, type WindowIssue } from "./receiveWindows";
import { peekCard, putCard } from "./cardCache";
import { CardSkeleton } from "./CardSkeleton";
import { defaultReceiveWindows, invalidateReceiveTimezone, readReceiveSettings, saveReceiveSettings, syncReceiveTimezone, type ReceiveSettingsState, type ReceiveWindow } from "./receiveTimezone";
import { showToast } from "./toast";
/** Debounce for autosave. Pending changes are also flushed as soon as the card closes. */
export const RECEIVE_AUTOSAVE_MS = 700;
const TOAST_MS = 2500;
type SaveResult = "saved" | "skipped" | "error";
function sameWindows(a: ReceiveWindow[], b: ReceiveWindow[]) {
  if (a.length !== b.length) return false;
  const key = (w: ReceiveWindow) => `${w.weekday}:${w.start_minute}:${w.end_minute}`;
  return [...a].map(key).sort().join("|") === [...b].map(key).sort().join("|");
}
const toHM=(m:number)=>`${String(Math.floor(m/60)%24).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`;
const steps=Array.from({length:96},(_,k)=>k*15);
// The 15-minute option lists are built once. React skips elements it has already rendered, so a tap anywhere in the card
// no longer re-renders the ~96 options of every time field.
const optionEl=(m:number)=><option key={m} value={m}>{m===1440?"24:00":toHM(m)}</option>;
const START_OPTIONS=steps.map(optionEl), END_OPTIONS=[...steps.filter(m=>m>0),1440].map(optionEl);
const TimeSelect=memo(function TimeSelect({label,value,day,index,field,onSet}:{label:string;value:number;day:number;index:number;field:"start_minute"|"end_minute";onSet:(day:number,index:number,field:"start_minute"|"end_minute",v:number)=>void}) {
  const end=field==="end_minute";
  const onGrid=end?(value===1440||(value>0&&value%15===0&&value<1440)):(value%15===0&&value<1440);
  const opts=useMemo(()=>onGrid?(end?END_OPTIONS:START_OPTIONS):[...new Set([...steps.filter(m=>!end||m>0),...(end?[1440]:[]),value])].sort((a,b)=>a-b).map(optionEl),[onGrid,end,value]);
  return <select aria-label={label} className="tsel" value={value} onChange={e=>onSet(day,index,field,+e.target.value)}>{opts}</select>;
});
const DA_DAYS=["mandag","tirsdag","onsdag","torsdag","fredag","lørdag","søndag"], EN_DAYS=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const cap=(x:string)=>x.charAt(0).toUpperCase()+x.slice(1);
function nextRange(ranges:{start_minute:number;end_minute:number}[]) {
  const last=ranges[ranges.length-1];
  // Leave a one-hour gap so the new range is not immediately merged as adjacent.
  const start=last && last.end_minute>last.start_minute ? last.end_minute+60 : 20*60;
  const end=Math.min(start+60, 1440);
  if (end<=start || start>1439) return { start_minute: 8*60, end_minute: 9*60 };
  return { start_minute: Math.min(start, 22*60), end_minute: Math.min(start, 22*60)+60 };
}
type DayRowProps={day:DayState;flagged:boolean;da:boolean;showCopy:boolean;labels:{from:string;to:string;remove:string};onToggle:(weekday:number)=>void;onSet:(day:number,index:number,field:"start_minute"|"end_minute",v:number)=>void;onAdd:(weekday:number)=>void;onRemove:(weekday:number,index:number)=>void;onCopy:(weekday:number)=>void};
/** One weekday, Google Business style: name, Åben/Lukket with a switch, one or more from–to windows, and add a window. “Kopiér til alle dage” is shown once, on the first open day. */
const DayRow=memo(function DayRow({day,flagged,da,showCopy,labels,onToggle,onSet,onAdd,onRemove,onCopy}:DayRowProps) {
  const full=(da?DA_DAYS:EN_DAYS)[day.weekday-1], name=cap(full);
  return <div className={"dayrow"+(flagged?" needs-attention":"")+(day.on?"":" is-closed")} role="listitem">
    <div className="dayrow-head">
      <span className="day-label">{name}</span>
      <span className={day.on?"day-open":"day-closed"}>{day.on?(da?"Åben":"Open"):(da?"Lukket":"Closed")}</span>
      <button type="button" role="switch" className="toggle-switch" aria-checked={day.on} aria-label={da?`Modtag beskeder ${full}`:`Receive messages on ${full}`} onClick={()=>onToggle(day.weekday)}><span className="switch-knob" aria-hidden="true"/></button>
    </div>
    <div className={"day-ranges"+(day.on?" is-open":"")} aria-hidden={!day.on||undefined} inert={!day.on||undefined}>
      <div className="day-ranges-inner">
      {day.ranges.map((r,i)=><div className="wrow" key={i}>
        <TimeSelect label={`${labels.from} ${full}${day.ranges.length>1?` ${i+1}`:""}`} value={r.start_minute} day={day.weekday} index={i} field="start_minute" onSet={onSet}/>
        <span className="dash" aria-hidden="true">–</span>
        <TimeSelect label={`${labels.to} ${full}${day.ranges.length>1?` ${i+1}`:""}`} value={r.end_minute} day={day.weekday} index={i} field="end_minute" onSet={onSet}/>
        {i===0
          ? <button type="button" className="icon day-add" aria-label={da?`Tilføj tidsrum på ${full}`:`Add time on ${full}`} title={da?"Tilføj tidsrum":"Add a time window"} onClick={()=>onAdd(day.weekday)}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
          : <button type="button" className="icon rm" aria-label={`${labels.remove} ${full} ${toHM(r.start_minute)}–${toHM(r.end_minute===1440?0:r.end_minute)}`} onClick={()=>onRemove(day.weekday,i)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg></button>}
      </div>)}
      {showCopy && <button type="button" className="day-copy" onClick={()=>onCopy(day.weekday)}>{da?"Kopiér til alle dage":"Copy to all days"}</button>}
      </div>
    </div>
  </div>;
});

export function ReceiveSettings({lang,conv}:{lang:Lang;conv:string;onCancel?:()=>void}) {
  const da=lang==="da", t=strings[lang];
  // Opens at once: last known settings (cardCache, fetched when the chat opened) are shown instantly and refreshed
  // in the background. Saving waits for that fresh read (fail-strict).
  const cacheKey=`receive:${conv}`;
  const [cached]=useState(()=>peekCard<{uid:string;s:ReceiveSettingsState}>(cacheKey));
  // With nothing saved yet, switching receive times on shows the default 18–19 week. While off, the week is collapsed.
  const shownWindows=(s:ReceiveSettingsState)=>!s.windows.length ? defaultReceiveWindows() : s.windows;
  const [uid,setUid]=useState(cached?.uid??""); const [base,setBase]=useState<ReceiveSettingsState|null>(cached?.s??null);
  const [enabled,setEnabled]=useState(cached?.s.enabled??false);
  const [days,setDays]=useState<DayState[]>(()=>windowsToDays(cached?shownWindows(cached.s):[]));
  const [fresh,setFresh]=useState(false); const dirty=useRef(false), daysTouched=useRef(false);
  const [loading,setLoading]=useState(!cached), [conflict,setConflict]=useState(false);
  const [error,setError]=useState(""), [message,setMessage]=useState(""), [issues,setIssues]=useState<WindowIssue[]>([]), [nudge,setNudge]=useState(false);
  const mounted=useRef(true), saving=useRef(false);
  const timerRef=useRef(0);
  const savePromiseRef=useRef<Promise<SaveResult>|null>(null);
  const lastSaveRef=useRef<SaveResult|null>(null);
  const langRef=useRef(lang); langRef.current=lang;
    const adopt=(s:ReceiveSettingsState)=>{
    setBase(s);setEnabled(s.enabled);dirty.current=false;daysTouched.current=false;
    setDays(windowsToDays(shownWindows(s)));
    setConflict(false);
  };
  const load=async()=>{
    setFresh(false);if(!base)setLoading(true);setError("");setMessage("");
    try { const user=(await supabase.auth.getSession()).data.session?.user.id; if(!user) throw new Error("unauthenticated"); await syncReceiveTimezone(user,true,conv); const s=await readReceiveSettings(user,conv); putCard(cacheKey,{uid:user,s});
      if(mounted.current){
        setUid(user);
        if(!dirty.current)adopt(s);
        // Edited on top of the last known values and the server has something else: never save over it silently.
        else if(JSON.stringify(s)!==JSON.stringify(base)){setBase(s);setConflict(true);lastSaveRef.current="error";setError(da?"Indstillingerne er ændret på en anden enhed. Hent dem igen, så ændringerne kan gemmes.":"Settings changed on another device. Reload them so changes can be saved.");}
        else setBase(s);
        setFresh(true);
      } }
    catch { if(mounted.current){ setBase(null); setError(da?"Modtagetiderne kunne ikke hentes. Prøv igen.":"Could not load receiving times. Please try again."); } }
    finally { if(mounted.current)setLoading(false); }
  };
  const windows=useMemo(()=>daysToWindows(days),[days]);
  const needsWindow=enabled && !windows.length;
  const latestRef=useRef({enabled,windows,base,uid,fresh,loading,conflict,needsWindow});
  latestRef.current={enabled,windows,base,uid,fresh,loading,conflict,needsWindow};
  const saveNow=async():Promise<SaveResult>=>{
    if(saving.current && savePromiseRef.current) return savePromiseRef.current;
    const run=(async():Promise<SaveResult>=>{
      const s=latestRef.current;
      if(!s.base||s.loading||!s.fresh) return "skipped";
      if(!dirty.current) return "skipped";
      const timezone=detectTimezone()??s.base.timezone??"";
      if(s.conflict||!timezone) return "skipped";
      if(s.enabled&&s.needsWindow){if(mounted.current)setNudge(true);return "skipped";}
      const found=s.enabled?windowIssues(s.windows).filter(x=>x.kind==="same"):[];
      if(found.length){if(mounted.current)setIssues(found);return "skipped";}
      // Switched off and the week untouched: keep exactly what is saved (or nothing) instead of storing a preview.
      let toSave:ReceiveWindow[]=!s.enabled&&!daysTouched.current&&s.base?s.base.windows:s.windows;
      if(s.enabled && s.windows.length){
        const merged=mergeWindows(s.windows);
        if(!merged){if(mounted.current){setIssues(windowIssues(s.windows).filter(x=>x.kind==="overlap"));setError(da?"Tiderne kunne ikke slås sammen. Ret overlap, der er længere end et døgn.":"The times could not be merged. Fix any overlap longer than 24 hours.");}return "skipped";}
        toSave=merged;
        if(merged!==s.windows && mounted.current) setDays(windowsToDays(merged));
      }
      if(s.base.is_controller && s.base.enabled===s.enabled && (s.base.timezone??"")===timezone && sameWindows(s.base.windows,toSave)){
        dirty.current=false;
        return "skipped";
      }
      saving.current=true;
      dirty.current=false;
      if(mounted.current)setError("");
      try {
        if((await supabase.auth.getSession()).data.session?.user.id!==s.uid)throw new Error("unauthenticated");
        const result=await saveReceiveSettings(s.uid,conv,s.base,{enabled:s.enabled,windows:toSave,mode:"auto",timezone,takeOver:!s.base.is_controller});
        invalidateReceiveTimezone(s.uid);
        putCard(cacheKey,{uid:s.uid,s:result});
        lastSaveRef.current="saved";
        if(mounted.current){ if(!dirty.current)adopt(result); else setBase(result); }
        return "saved";
      } catch(e) {
        dirty.current=true;
        lastSaveRef.current="error";
        if(mounted.current){const isConflict=/settings_conflict|timezone_control_required|timezone_not_controller/.test(String((e as {message?:string})?.message??e));setConflict(isConflict);setError(isConflict?(da?"Indstillingerne er ændret på en anden enhed. Hent dem igen, så ændringerne kan gemmes.":"Settings changed on another device. Reload them so changes can be saved."):(da?"Kunne ikke gemme Modtagetider – prøv igen.":"Could not save receive times – try again."));}
        return "error";
      } finally {
        saving.current=false;
        if(dirty.current && mounted.current) {
          window.clearTimeout(timerRef.current);
          timerRef.current=window.setTimeout(()=>{void saveNowRef.current();},RECEIVE_AUTOSAVE_MS);
        }
      }
    })();
    savePromiseRef.current=run;
    try { return await run; }
    finally { if(savePromiseRef.current===run) savePromiseRef.current=null; }
  };
  const saveNowRef=useRef(saveNow); saveNowRef.current=saveNow;
  const schedule=()=>{ window.clearTimeout(timerRef.current); timerRef.current=window.setTimeout(()=>{void saveNowRef.current();},RECEIVE_AUTOSAVE_MS); };
  useEffect(()=>{ if(fresh && dirty.current) schedule(); },[fresh]);
  useEffect(()=>{
    mounted.current=true; void load();
    return()=>{
      window.clearTimeout(timerRef.current);
      const tClose=strings[langRef.current];
      const finish=async()=>{
        let result:SaveResult="skipped";
        if(savePromiseRef.current) result=await savePromiseRef.current;
        if(dirty.current) result=await saveNowRef.current();
        const outcome=result==="skipped"?lastSaveRef.current:result;
        if(outcome==="error") showToast(tClose.windowsSaveFailed,{ms:TOAST_MS});
        else if(outcome==="saved") showToast(tClose.windowsSaved,{tone:"success",ms:TOAST_MS});
      };
      mounted.current=false;
      void finish();
    };
  },[conv]);
  // Stable handlers: the weekday rows are memoised, so a tap only re-renders the row that changed.
  const changed=useCallback(()=>{dirty.current=true;setMessage("");setError("");setIssues([]);setNudge(false);schedule();},[]);
  const patchDay=useCallback((weekday:number,fn:(d:DayState)=>DayState)=>{daysTouched.current=true;setDays(ds=>ds.map(d=>d.weekday===weekday?fn(d):d));changed();},[changed]);
  const onToggleDay=useCallback((weekday:number)=>patchDay(weekday,d=>({...d,on:!d.on,ranges:d.ranges.length?d.ranges:[{start_minute:18*60,end_minute:19*60}]})),[patchDay]);
  const onSetTime=useCallback((weekday:number,index:number,field:"start_minute"|"end_minute",v:number)=>patchDay(weekday,d=>({...d,ranges:d.ranges.map((x,k)=>k===index?{...x,[field]:v}:x)})),[patchDay]);
  const onAddRange=useCallback((weekday:number)=>patchDay(weekday,d=>({...d,ranges:[...d.ranges,nextRange(d.ranges)]})),[patchDay]);
  const onRemoveRange=useCallback((weekday:number,index:number)=>patchDay(weekday,d=>({...d,ranges:d.ranges.filter((_,k)=>k!==index)})),[patchDay]);
  const onCopyDay=useCallback((weekday:number)=>{
    daysTouched.current=true;
    setDays(ds=>{const src=ds.find(d=>d.weekday===weekday)!;return ds.map(d=>d.weekday===weekday?d:{weekday:d.weekday,on:src.on,ranges:src.ranges.map(r=>({...r}))});});
    changed();const full=(da?DA_DAYS:EN_DAYS)[weekday-1];
    setMessage(da?`Tiderne fra ${full} er kopieret til alle dage.`:`Times from ${full} were copied to all days.`);
  },[changed,da]);
  const toggleEnabled=(on:boolean)=>{
    setEnabled(on);
    if(on && !days.some(d=>d.on)){daysTouched.current=true;setDays(windowsToDays(defaultReceiveWindows()));}
    changed();
  };
  const dayLabels=useMemo(()=>({from:t.from,to:t.to,remove:t.remove}),[t]);
  if(loading)return <CardSkeleton lang={lang} label={da?"Henter modtagetider…":"Loading receiving times…"} minHeight={500} rows={[60,"gap",90,90,90,90,90,90,90,"gap",45,80]} />;
  if(!base)return <><p className="err" role="alert">{error}</p><button type="button" onClick={()=>void load()}>{da?"Prøv igen":"Try again"}</button></>;
  const copyWeekday=days.find(d=>d.on)?.weekday;
  return <div className="times">
    <fieldset className="receive-fields">
      <div className="setting-row times-enable">
        <div className="setting-text"><span className="setting-title" id="times-enable-label">{t.windowsOn}</span></div>
        <button type="button" role="switch" className="toggle-switch" aria-checked={enabled} aria-labelledby="times-enable-label" onClick={()=>toggleEnabled(!enabled)}><span className="switch-knob" aria-hidden="true"/></button>
      </div>
      {!enabled&&<p className="meta days-hint" id="days-hint">{da?"Modtagetider er slået fra, så beskeder kommer frem med det samme. Slå dem til for at ændre tiderne.":"Receive times are off, so messages arrive right away. Turn them on to change the times."}</p>}
      <div className={"times-details"+(enabled?" is-open":"")} aria-hidden={!enabled||undefined}>
        <div className="times-details-inner" inert={!enabled||undefined}>
          <h3 className="days-title">{da?"Tidsrum for beskeder":"Message times"}</h3>
          <p className="meta days-hint" id="days-hint-on">{da?"Modtagetider betyder, at du kun får nye beskeder i de tidsrum, du vælger her. Beskeder, der kommer uden for tidsrummene, venter og når frem, når næste tidsrum begynder. Tiderne følger altid telefonens tidszone.":"Receive times mean you only get new messages in the times you choose here. Messages that arrive outside the times wait and reach you when the next time window begins. The times always follow your phone’s timezone."}</p>
          <div className="daylist" role="list" aria-describedby="days-hint-on">
            {days.map(day=><DayRow key={day.weekday} day={day} da={da} labels={dayLabels} showCopy={day.weekday===copyWeekday}
              flagged={issues.some(x=>x.kind==="same"?windows[x.index]?.weekday===day.weekday:x.weekday===day.weekday)}
              onToggle={onToggleDay} onSet={onSetTime} onAdd={onAddRange} onRemove={onRemoveRange} onCopy={onCopyDay}/>)}
          </div>
          {days.some(d=>d.on&&d.ranges.some(r=>r.end_minute<r.start_minute))&&<p className="meta wnote">{da?"Slutter et tidsrum før det starter, fortsætter det over midnat.":"A window that ends before it starts continues past midnight."}</p>}
          {issues.length>0&&<div className="field-hint-block" role="alert">{[...new Set(issues.map(x=>`${x.kind}:${x.weekday}`))].map(k=>{const [kind,d]=k.split(":");const day=(da?DA_DAYS:EN_DAYS)[+d-1];return <p key={k} className="field-hint">{kind==="overlap"?(da?`Tiderne overlapper for ${day}.`:`The times overlap on ${day}.`):(da?`Start og slut er ens for ${day}.`:`Start and end are the same on ${day}.`)}</p>;})}</div>}
          {needsWindow&&<p className={nudge?"field-hint":"meta"} role={nudge?"alert":"status"}>{da?"Tilføj mindst ét tidsrum, eller slå modtagetider fra.":"Add at least one time window, or turn receive times off."}</p>}
          {message&&<p className="meta times-copied" role="status">{message}</p>}
        </div>
      </div>
    </fieldset>
    {error&&<p className="err" role="alert">{error}</p>}{conflict&&<button type="button" className="ghost" onClick={()=>{dirty.current=false;void load();}}>{da?"Hent gemte indstillinger":"Reload saved settings"}</button>}
  </div>;
}
