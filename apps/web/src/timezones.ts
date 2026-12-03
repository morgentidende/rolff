import { timezoneCountries } from "./timezoneCountries";
import type { Lang } from "./i18n";
const citiesDa: Record<string,string> = { Copenhagen:"København", Godthab:"Nuuk", Vienna:"Wien", Warsaw:"Warszawa", Rome:"Rom", Prague:"Prag", Athens:"Athen", Lisbon:"Lissabon", Brussels:"Bruxelles", Moscow:"Moskva", Bucharest:"Bukarest" };
export function detectTimezone(): string | null {
  try { const zone=Intl.DateTimeFormat().resolvedOptions().timeZone; if (!zone) return null; new Intl.DateTimeFormat("en",{timeZone:zone}); return zone; } catch { return null; }
}
// Intl objects are expensive to construct (one DateTimeFormat per zone, one DisplayNames per lookup used to run on every
// render of the Modtagetider card). Build each once and reuse it.
const displayNames=new Map<string,Intl.DisplayNames|null>();
function regionNames(lang: string): Intl.DisplayNames | null {
  if (!displayNames.has(lang)) { try { displayNames.set(lang,new Intl.DisplayNames([lang],{type:"region"})); } catch { displayNames.set(lang,null); } }
  return displayNames.get(lang)!;
}
function countryNames(zone: string, lang: string): string {
  const names=regionNames(lang);
  return (timezoneCountries[zone]??[]).map(c=>{ try { return names?.of(c)??c; } catch { return c; } }).join(", ");
}
const zoneFormatters=new Map<string,Intl.DateTimeFormat|null>();
function zoneFormatter(zone: string): Intl.DateTimeFormat | null {
  if (!zoneFormatters.has(zone)) {
    try { zoneFormatters.set(zone,new Intl.DateTimeFormat("en-US",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"})); } catch { zoneFormatters.set(zone,null); }
  }
  return zoneFormatters.get(zone)!;
}
/** Minutes ahead of UTC at `at` (DST-aware). */
export function timezoneOffsetMinutes(zone: string, at=new Date()): number | null {
  try {
    const dtf=zoneFormatter(zone); if (!dtf) return null;
    const parts=Object.fromEntries(dtf.formatToParts(at).filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));
    const asUTC=Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second);
    return Math.round((asUTC-at.getTime())/60000);
  } catch { return null; }
}
export function formatUtcOffset(mins: number): string {
  if (mins===0) return "UTC+0";
  const sign=mins>0?"+":"-";
  const abs=Math.abs(mins);
  const h=Math.floor(abs/60);
  const m=abs%60;
  return m?`UTC${sign}${h}:${String(m).padStart(2,"0")}`:`UTC${sign}${h}`;
}
function placeName(zone: string, lang: Lang): string {
  if (zone==="Europe/Copenhagen" && lang==="da") return "København – dansk tid";
  const last=zone.split("/").at(-1)!;
  const city=(lang==="da" ? citiesDa[last] : null) ?? last.replaceAll("_"," ");
  const countries=countryNames(zone,lang);
  return countries ? `${city} – ${countries}` : city;
}
export function timezoneLabel(zone: string, lang: Lang, at=new Date()): string {
  if (!zone) return lang==="da" ? "Vælg tidszone" : "Choose timezone";
  if (zone==="UTC" || zone==="Etc/UTC") return "UTC";
  const offset=timezoneOffsetMinutes(zone,at);
  const prefix=offset===null?"":`${formatUtcOffset(offset)} · `;
  return prefix+placeName(zone,lang);
}
const fold=(s:string)=>s.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase().replaceAll("ø","o").replaceAll("æ","ae").replaceAll("œ","oe");
function isListedZone(zone: string): boolean {
  if (!zone || zone==="UTC" || zone==="Etc/UTC") return false;
  if (zone==="Factory" || zone.startsWith("Etc/") || zone.startsWith("SystemV/") || zone.startsWith("posix/") || zone.startsWith("right/")) return false;
  return true;
}
let listed:string[]|null=null;
function allZones(current: string): string[] {
  if (!listed) {
    const intl=Intl as typeof Intl & {supportedValuesOf?: (key:string)=>string[]};
    let supported:string[]=[]; try { supported=intl.supportedValuesOf?.("timeZone")??[]; } catch { /* Static public-domain fallback below. */ }
    listed=(supported.length?supported:Object.keys(timezoneCountries)).filter(isListedZone);
  }
  const set=new Set(listed);
  if (current && current!=="UTC" && current!=="Etc/UTC") set.add(current);
  return [...set];
}
/** One precomputed row per zone: offset, label and folded search text are worked out once, not on every render or keystroke. */
type ZoneRow = { zone: string; offset: number; place: string; label: string; text: string };
const indexes=new Map<string,ZoneRow[]>();
const collators=new Map<string,Intl.Collator>();
const collator=(lang: Lang)=>{ let c=collators.get(lang); if (!c) { c=new Intl.Collator(lang); collators.set(lang,c); } return c; };
function buildRow(zone: string, lang: Lang, at: Date): ZoneRow {
  const offset=timezoneOffsetMinutes(zone,at);
  const place=placeName(zone,lang);
  const label=zone==="UTC"?"UTC":(offset===null?"":`${formatUtcOffset(offset)} · `)+place;
  const text=fold([zone,label,countryNames(zone,"da"),countryNames(zone,"en")].join(" "));
  return { zone, offset: offset??0, place, label, text };
}
/** Sorted rows (UTC pinned first), cached per language and hour, since the offsets only change with daylight saving. */
function zoneIndex(current: string, lang: Lang, at: Date): ZoneRow[] {
  const zones=allZones(current), key=`${lang}|${Math.floor(at.getTime()/3600000)}|${zones.length}|${current}`;
  const hit=indexes.get(key); if (hit) return hit;
  if (indexes.size>=6) indexes.clear();
  const col=collator(lang);
  const rows=zones.map(z=>buildRow(z,lang,at)).sort((a,b)=>a.offset-b.offset||col.compare(a.place,b.place));
  const built=[buildRow("UTC",lang,at),...rows];
  indexes.set(key,built); return built;
}
/** Build the list in advance (call when idle) so the first tap on "Brug en fast tidszone" has nothing left to compute. */
export function warmTimezones(current: string, lang: Lang): void { try { zoneIndex(current,lang,new Date()); } catch { /* optional */ } }
/** Matching rows with their ready-made labels, so rendering the list does no per-row work. */
export function searchTimezoneRows(query: string, current: string, lang: Lang, at=new Date()): { zone: string; label: string }[] {
  const terms=fold(query.trim()).split(/\s+/).filter(Boolean);
  return zoneIndex(current,lang,at).filter(r=>!terms.length||terms.every(t=>r.text.includes(t)));
}
export function searchTimezones(query: string, current: string, lang: Lang, at=new Date()): string[] {
  return searchTimezoneRows(query,current,lang,at).map(r=>r.zone);
}
/** The zone itself when it is not one of the regular list entries (e.g. an unusual stored zone), else "". */
export function unlistedZone(zone: string): string {
  if (!zone || zone==="UTC" || zone==="Etc/UTC") return "";
  allZones(""); return listed!.includes(zone) ? "" : zone;
}
