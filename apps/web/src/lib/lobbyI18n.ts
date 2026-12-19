// Lobby strings (top bar, promo banner, category pills, match times). English + Amharic follow the app language switch;
// Afaan Oromo ("om") is used when the page language is set to Oromo (document.documentElement.lang starts with "om"),
// the same convention as RoadCrossGame. Anything missing falls back to English.
export type Code = "en" | "am" | "om";
export const codeOf = (lang: string): Code => {
  if (lang === "am") return "am";
  try { if (typeof document !== "undefined" && document.documentElement.lang?.toLowerCase().startsWith("om")) return "om"; } catch { /* ignore */ }
  return "en";
};

type Dict = Record<string, string>;
const en: Dict = {
  deposit: "Deposit", login: "Log in", register: "Register", balance: "Balance", homeAria: "AKbet home",
  all: "All", crash: "Crash", instant: "Instant", sports: "Sports", virtuals: "Virtuals", live: "Live", soon: "Soon", categories: "Game categories", promos: "Promotions",
  p1t: "Deposit in minutes", p1s: "Pay your agent, send the receipt and start playing.", p1c: "Deposit",
  p2t: "Play your way", p2s: "Crash, slots, dice and more. Every round has a fairness proof you can check.", p2c: "Play now",
  p3t: "Stay in control", p3s: "Set limits or take a break any time.", p3c: "Responsible play",
  today: "Today", tomorrow: "Tomorrow", inMin: "in {n} min",
};
const am: Dict = {
  deposit: "አስገባ", login: "ግባ", register: "ተመዝገብ", balance: "ቀሪ ሂሳብ", homeAria: "AKbet መነሻ",
  all: "ሁሉም", crash: "ክራሽ", instant: "ፈጣን", sports: "ስፖርት", virtuals: "ቨርቹዋል", live: "ቀጥታ", soon: "በቅርቡ", categories: "የጨዋታ ምድቦች", promos: "ማስታወቂያዎች",
  p1t: "በደቂቃዎች ውስጥ ያስገቡ", p1s: "ለወኪልዎ ይክፈሉ፣ ደረሰኙን ይላኩ እና መጫወት ይጀምሩ።", p1c: "ገንዘብ አስገባ",
  p2t: "በራስዎ መንገድ ይጫወቱ", p2s: "ክራሽ፣ ስሎቶች፣ ዳይስ እና ሌሎችም። እያንዳንዱ ዙር የሚያረጋግጡት የፍትሃዊነት ማረጋገጫ አለው።", p2c: "አሁን ተጫወት",
  p3t: "ቁጥጥሩ በእጅዎ", p3s: "ገደብ ያዘጋጁ ወይም በማንኛውም ጊዜ እረፍት ይውሰዱ።", p3c: "ኃላፊነት ያለው ጨዋታ",
  today: "ዛሬ", tomorrow: "ነገ", inMin: "በ{n} ደቂቃ",
};
const om: Dict = {
  deposit: "Galchi", login: "Seeni", register: "Galmaa'i", balance: "Balansii", homeAria: "AKbet jalqaba",
  all: "Hunda", crash: "Crash", instant: "Battalumatti", sports: "Ispoortii", virtuals: "Virtual", live: "Kallattiin", soon: "Dhiyeenyatti", categories: "Gosoota taphaa", promos: "Beeksisa",
  p1t: "Daqiiqaa muraasa keessatti galchaa", p1s: "Eejjentii keessaniif kaffalaa, ragaa ergaa, taphachuu jalqabaa.", p1c: "Galchi",
  p2t: "Akkuma jaallattan taphadhaa", p2s: "Crash, slot, dice fi kanneen biroo. Round tokko tokkoon ragaa haqummaa qaba.", p2c: "Amma taphadhu",
  p3t: "To'annoon harka keessan jira", p3s: "Daangaa kaa'aa ykn yeroo kamiyyuu boqonnaa fudhadhaa.", p3c: "Taphaa itti gaafatamummaa",
  today: "Har'a", tomorrow: "Boru", inMin: "daqiiqaa {n} keessatti",
};
export const LB: Record<Code, Dict> = { en, am, om };
export const lb = (code: Code, key: string): string => LB[code][key] ?? en[key] ?? key;

/** Kick-off label for a match row. The sportsbook is pre-match only, so there is no LIVE state: "in 25 min" is the closest it gets. */
export function whenLabel(iso: string, code: Code): { text: string; soon: boolean } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: "", soon: false };
  const now = new Date();
  const ms = d.getTime() - now.getTime();
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (ms > 0 && ms < 3_600_000) return { text: lb(code, "inMin").replace("{n}", String(Math.max(1, Math.round(ms / 60000)))), soon: true };
  if (d.toDateString() === now.toDateString()) return { text: `${lb(code, "today")} ${hm}`, soon: false };
  if (d.toDateString() === new Date(now.getTime() + 86_400_000).toDateString()) return { text: `${lb(code, "tomorrow")} ${hm}`, soon: false };
  return { text: `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${hm}`, soon: false };
}
