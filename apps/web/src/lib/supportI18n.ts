// Support chat strings (customer chat, intake bot, staff inbox). English + Amharic follow the app language switch;
// Afaan Oromo ("om") is used when the page language is set to Oromo (document.documentElement.lang starts with "om"), the same
// convention as RoadCrossGame. Anything missing falls back to English.
export type Code = "en" | "am" | "om";
export const codeOf = (lang: string): Code => {
  if (lang === "am") return "am";
  try { if (typeof document !== "undefined" && document.documentElement.lang?.toLowerCase().startsWith("om")) return "om"; } catch { /* ignore */ }
  return "en";
};

export const CATS = ["deposit", "withdrawal", "agent_coin", "other"] as const;
export type Cat = (typeof CATS)[number];
/** Same quick-reply codes as the server (services/api/src/support/bot.ts). */
export const QUICK_CODES: Record<Cat, string[]> = {
  deposit: ["paid_not_credited", "deposit_rejected", "wrong_amount", "agent_silent"],
  withdrawal: ["wd_pending_long", "wd_rejected", "wd_not_received", "wd_wrong_amount"],
  agent_coin: ["coin_request_pending", "payment_method", "limit_question"],
  other: ["account_help", "other_issue"],
};
/** Which details the bot asks for (the server also validates them). */
export const ASKS: Record<Cat, { reference: boolean; amount: boolean }> = {
  deposit: { reference: true, amount: true },
  withdrawal: { reference: true, amount: true },
  agent_coin: { reference: true, amount: true },
  other: { reference: false, amount: false },
};

type Dict = Record<string, string>;
const en: Dict = {
  chat: "Chat", title: "Support chat", newTicket: "New ticket", myTickets: "My tickets", noTickets: "No tickets yet. Tap New ticket if you have a deposit or withdrawal problem.",
  back: "Back", send: "Send", sending: "Sending...", typeMessage: "Write a message", offline: "You are offline. We will refresh when you are back online.",
  loadFail: "Could not load. Check your connection.", tryAgain: "Try again", ticket: "Ticket", unread: "new", startOver: "Start over", undo: "Back",
  who_customer: "You", who_bot: "Assistant", who_agent: "Agent", who_support: "Support team", who_sub_admin: "Sub-Agent", who_super_admin: "Admin", s_assign: "Hand to Sub-Agent", s_assignPick: "Choose a Sub-Agent", s_noAssignees: "No Sub-Agent available.", s_close: "Close ticket", s_assigned_ok: "Handed over.",
  st_OPEN: "Open", st_IN_REVIEW: "In review", st_RESOLVED: "Resolved", st_ESCALATED: "Escalated",
  cat_deposit: "Deposit Help", cat_withdrawal: "Withdrawal Help", cat_agent_coin: "Agent coin / payment", cat_other: "Other",
  askCategory: "Hi! I'm the support assistant. What do you need help with?", askQuick: "What happened? Tap the closest one.", ownWords: "Write it in my own words",
  askRef: "Send the transaction / reference ID from your payment receipt. You can skip it if you do not have it.", askAmount: "How much was it? Numbers only, for example 500 or 500.50.",
  askSummary: "Tell us what happened.", askMore: "Anything to add? (optional)", skip: "Skip", next: "Next", sendTicket: "Send to support",
  refPlaceholder: "Reference / transaction ID", amtPlaceholder: "Amount", summaryPlaceholder: "Describe the problem",
  badRef: "The reference must be 4 to 64 letters or digits.", badAmount: "Enter a valid amount with at most 2 decimals.", summaryRequired: "Please describe the problem in a few words.",
  tooManyOpen: "You already have open tickets. Add to one of them or wait until it is resolved.", tooManyToday: "Too many tickets today. Please add to an existing ticket.",
  fail: "Could not send. Nothing was lost: tap send again.", safetyNote: "Support never changes your balance from this chat. Deposits and withdrawals are handled in the wallet by your agent or the admin.",
  linked: "Linked request", reference: "Reference", amount: "Amount", details: "Details", category: "Category", reopenHint: "Writing here reopens a resolved ticket.",
  // staff
  s_title: "Support tickets", s_queue: "Queue", s_mine: "Mine", s_escalated: "Escalated", s_all: "All", s_awaiting: "Waiting for reply", s_none: "No tickets here.",
  s_customer: "Customer", s_agent: "Agent", s_assigned: "Handled by", s_unassigned: "Not taken yet", s_claim: "Take this ticket", s_reply: "Reply to customer", s_internal: "Internal note",
  s_internalHint: "Internal notes are visible to staff only. The customer never sees them.", s_noteOptional: "Note for staff (optional)", s_setStatus: "Set status", s_sendReply: "Send reply", s_sendNote: "Save note",
  s_internalTag: "Internal", s_noMoney: "This chat cannot change any balance, deposit or withdrawal. Decide those in the Queue / Wallet screens.", s_refresh: "Refresh", s_linkedStatus: "Customer's request status",
  s_forbidden: "You can no longer act on this ticket.",
};
const am: Dict = {
  chat: "ውይይት", title: "የድጋፍ ውይይት", newTicket: "አዲስ ትኬት", myTickets: "የእኔ ትኬቶች", noTickets: "እስካሁን ትኬት የለም። የገንዘብ ማስገባት ወይም ማውጣት ችግር ካለ አዲስ ትኬትን ይጫኑ።",
  back: "ተመለስ", send: "ላክ", sending: "በመላክ ላይ...", typeMessage: "መልዕክት ይጻፉ", offline: "ከመስመር ውጭ ነዎት። ሲመለሱ እናድሳለን።",
  loadFail: "መጫን አልተቻለም። ግንኙነትዎን ያረጋግጡ።", tryAgain: "እንደገና ሞክር", ticket: "ትኬት", unread: "አዲስ", startOver: "እንደገና ጀምር", undo: "ተመለስ",
  who_customer: "እርስዎ", who_bot: "ረዳት", who_agent: "ወኪል", who_support: "የድጋፍ ቡድን", who_sub_admin: "ንዑስ ወኪል", who_super_admin: "አስተዳዳሪ", s_assign: "ለንዑስ ወኪል ስጥ", s_assignPick: "ንዑስ ወኪል ይምረጡ", s_noAssignees: "ንዑስ ወኪል የለም።", s_close: "ትኬቱን ዝጋ", s_assigned_ok: "ተላልፏል።",
  st_OPEN: "ክፍት", st_IN_REVIEW: "በግምገማ ላይ", st_RESOLVED: "ተፈትቷል", st_ESCALATED: "ወደ ድጋፍ ቡድን ተልኳል",
  cat_deposit: "የገንዘብ ማስገባት ችግር", cat_withdrawal: "የገንዘብ ማውጣት ችግር", cat_agent_coin: "የወኪል ሳንቲም / ክፍያ", cat_other: "ሌላ",
  askCategory: "ሰላም! እኔ የድጋፍ ረዳት ነኝ። በምን ልርዳዎት?", askQuick: "ምን ሆነ? በጣም የሚመስለውን ይንኩ።", ownWords: "በራሴ ቃላት እጽፋለሁ",
  askRef: "ከክፍያ ደረሰኝዎ የግብይት / ማጣቀሻ ቁጥሩን ይላኩ። ከሌለዎት መዝለል ይችላሉ።", askAmount: "ምን ያህል ነበር? ቁጥር ብቻ፣ ለምሳሌ 500 ወይም 500.50።",
  askSummary: "ምን እንደተፈጠረ ይንገሩን።", askMore: "የሚጨምሩት አለ? (አማራጭ)", skip: "ዝለል", next: "ቀጥል", sendTicket: "ለድጋፍ ላክ",
  refPlaceholder: "የማጣቀሻ / የግብይት ቁጥር", amtPlaceholder: "መጠን", summaryPlaceholder: "ችግሩን ይግለጹ",
  badRef: "ማጣቀሻው ከ4 እስከ 64 ፊደላት ወይም ቁጥሮች መሆን አለበት።", badAmount: "ትክክለኛ መጠን ያስገቡ (ቢበዛ 2 ዲጂት ከነጥብ በኋላ)።", summaryRequired: "እባክዎ ችግሩን በጥቂት ቃላት ይግለጹ።",
  tooManyOpen: "ክፍት ትኬቶች አሉዎት። ከእነሱ በአንዱ ላይ ይጨምሩ ወይም እስኪፈታ ይጠብቁ።", tooManyToday: "ዛሬ ብዙ ትኬቶች ተከፍተዋል። ባለው ትኬት ላይ ይጨምሩ።",
  fail: "መላክ አልተቻለም። ምንም አልጠፋም፤ እንደገና ላክን ይጫኑ።", safetyNote: "ድጋፍ ከዚህ ውይይት የቀሪ ሂሳብዎን በፍጹም አይቀይርም። ማስገባትና ማውጣት በወኪልዎ ወይም በአስተዳዳሪ በቦርሳው ውስጥ ይከናወናል።",
  linked: "የተያያዘ ጥያቄ", reference: "ማጣቀሻ", amount: "መጠን", details: "ዝርዝር", category: "ምድብ", reopenHint: "እዚህ መጻፍ የተፈታ ትኬትን እንደገና ይከፍታል።",
  s_title: "የድጋፍ ትኬቶች", s_queue: "ወረፋ", s_mine: "የእኔ", s_escalated: "ወደ ላይ የተላከ", s_all: "ሁሉም", s_awaiting: "መልስ የሚጠብቁ", s_none: "እዚህ ትኬት የለም።",
  s_customer: "ደንበኛ", s_agent: "ወኪል", s_assigned: "የያዘው", s_unassigned: "ገና አልተወሰደም", s_claim: "ይህን ትኬት ውሰድ", s_reply: "ለደንበኛው መልስ", s_internal: "የውስጥ ማስታወሻ",
  s_internalHint: "የውስጥ ማስታወሻዎች ለሠራተኞች ብቻ ይታያሉ። ደንበኛው በፍጹም አያያቸውም።", s_noteOptional: "ለሠራተኞች ማስታወሻ (አማራጭ)", s_setStatus: "ሁኔታ ቀይር", s_sendReply: "መልስ ላክ", s_sendNote: "ማስታወሻ አስቀምጥ",
  s_internalTag: "የውስጥ", s_noMoney: "ይህ ውይይት ቀሪ ሂሳብን፣ ማስገባትን ወይም ማውጣትን አይቀይርም። እነዚያን በወረፋ / ቦርሳ ማያዎች ይወስኑ።", s_refresh: "አድስ", s_linkedStatus: "የደንበኛው ጥያቄ ሁኔታ",
  s_forbidden: "በዚህ ትኬት ላይ መስራት አይችሉም።",
};
const om: Dict = {
  chat: "Haasaa", title: "Haasaa deeggarsaa", newTicket: "Tikeetii haaraa", myTickets: "Tikeetiiwwan koo", noTickets: "Tikeetiin hin jiru. Rakkoo galchaa ykn baasii yoo qabaattan Tikeetii haaraa tuqaa.",
  back: "Duubatti", send: "Ergi", sending: "Ergaa jira...", typeMessage: "Ergaa barreessi", offline: "Interneetii hin qabdan. Deebitanii yeroo argattan ni haaromsina.",
  loadFail: "Fe'uun hin danda'amne. Walqunnamtii keessan mirkaneessaa.", tryAgain: "Irra deebi'ii yaali", ticket: "Tikeetii", unread: "haaraa", startOver: "Irra deebi'ii jalqabi", undo: "Duubatti",
  who_customer: "Isin", who_bot: "Gargaaraa", who_agent: "Eejjentii", who_support: "Garee deeggarsaa", who_sub_admin: "Ejaansii Xiqqaa", who_super_admin: "Bulchaa", s_assign: "Ejaansii Xiqqaatti kenni", s_assignPick: "Ejaansii Xiqqaa filadhu", s_noAssignees: "Ejaansiin Xiqqaan hin jiru.", s_close: "Tikeetii cufi", s_assigned_ok: "Dabarfameera.",
  st_OPEN: "Banaa", st_IN_REVIEW: "Ilaalamaa jira", st_RESOLVED: "Furameera", st_ESCALATED: "Gara garee deeggarsaatti ergameera",
  cat_deposit: "Rakkoo galchaa", cat_withdrawal: "Rakkoo baasii", cat_agent_coin: "Beeksisa eejjentii / kaffaltii", cat_other: "Kan biraa",
  askCategory: "Akkam! Ani gargaaraa deeggarsaati. Maal irratti isin gargaaruu?", askQuick: "Maaltu ta'e? Kan itti dhiyaatu tuqaa.", ownWords: "Jecha ofiitiin barreessa",
  askRef: "Lakkoofsa daldalaa / wabii ragaa kaffaltii keessanii ergaa. Yoo hin qabne irra darbuu dandeessu.", askAmount: "Meeqa ture? Lakkoofsa qofa, fkn 500 ykn 500.50.",
  askSummary: "Maal akka ta'e nutti himaa.", askMore: "Kan dabaltan jiraa? (filannoo)", skip: "Irra darbi", next: "Itti fufi", sendTicket: "Deeggarsaaf ergi",
  refPlaceholder: "Lakkoofsa wabii / daldalaa", amtPlaceholder: "Hanga", summaryPlaceholder: "Rakkoo ibsaa",
  badRef: "Wabiin qubee ykn lakkoofsa 4 hanga 64 ta'uu qaba.", badAmount: "Hanga sirrii galchaa (iddoo desimaalaa 2 gadi).", summaryRequired: "Rakkoo isaa jechoota muraasaan ibsaa.",
  tooManyOpen: "Tikeetiin banaa qabdu. Isa tokko irratti dabaluu ykn hanga furamutti eegaa.", tooManyToday: "Har'a tikeetii baay'ee banameera. Isa jiru irratti dabalaa.",
  fail: "Erguun hin danda'amne. Homtuu hin dhabamne: irra deebi'ii ergi tuqaa.", safetyNote: "Deeggarsi haasaa kana irraa balansii keessan gonkumaa hin jijjiiru. Galchaa fi baasiin eejjentii ykn bulchaan korniyaa keessatti raawwatama.",
  linked: "Gaaffii walitti hidhame", reference: "Wabii", amount: "Hanga", details: "Bal'ina", category: "Gosa", reopenHint: "Asitti barreessuun tikeetii furame deebi'ee bana.",
  s_title: "Tikeetii deeggarsaa", s_queue: "Tarree", s_mine: "Kan koo", s_escalated: "Ol ergame", s_all: "Hunda", s_awaiting: "Deebii eegan", s_none: "Asitti tikeetiin hin jiru.",
  s_customer: "Maamila", s_agent: "Eejjentii", s_assigned: "Kan qabate", s_unassigned: "Hin fudhatamne", s_claim: "Tikeetii kana fudhadhu", s_reply: "Maamilaaf deebisi", s_internal: "Yaadannoo keessaa",
  s_internalHint: "Yaadannoon keessaa hojjettootaaf qofa mul'ata. Maamilli gonkumaa hin argu.", s_noteOptional: "Yaadannoo hojjettootaaf (filannoo)", s_setStatus: "Haala jijjiiri", s_sendReply: "Deebii ergi", s_sendNote: "Yaadannoo olkaa'i",
  s_internalTag: "Keessaa", s_noMoney: "Haasaan kun balansii, galchaa ykn baasii hin jijjiiru. Isaan kana Tarree / Korniyaa keessatti murteessaa.", s_refresh: "Haaromsi", s_linkedStatus: "Haala gaaffii maamilaa",
  s_forbidden: "Tikeetii kana irratti hojjechuu hin dandeessan.",
};
export const T: Record<Code, Dict> = { en, am, om };
export const tr = (code: Code, key: string): string => T[code][key] ?? en[key] ?? key;

const quickEn: Dict = {
  paid_not_credited: "I paid but my balance did not change", deposit_rejected: "My deposit was rejected", wrong_amount: "The wrong amount was credited", agent_silent: "My agent is not answering",
  wd_pending_long: "My withdrawal is pending for too long", wd_rejected: "My withdrawal was rejected", wd_not_received: "It says paid but I did not receive the money", wd_wrong_amount: "I received the wrong amount",
  coin_request_pending: "My coin request is still pending", payment_method: "Problem with the agent's payment method", limit_question: "Question about my limit or cycle",
  account_help: "Problem with my account", other_issue: "Something else",
};
const quickAm: Dict = {
  paid_not_credited: "ከፍያለሁ ግን ቀሪ ሂሳቤ አልተለወጠም", deposit_rejected: "ገንዘብ ማስገባቴ ውድቅ ሆኗል", wrong_amount: "የተሳሳተ መጠን ገቢ ሆኗል", agent_silent: "ወኪሌ አይመልስም",
  wd_pending_long: "ገንዘብ ማውጣቴ ለረጅም ጊዜ በመጠባበቅ ላይ ነው", wd_rejected: "ገንዘብ ማውጣቴ ውድቅ ሆኗል", wd_not_received: "ተከፍሏል ይላል ግን ገንዘቡ አልደረሰኝም", wd_wrong_amount: "የተሳሳተ መጠን ደርሶኛል",
  coin_request_pending: "የሳንቲም ጥያቄዬ አሁንም በመጠባበቅ ላይ ነው", payment_method: "በወኪሉ የክፍያ ዘዴ ላይ ችግር አለ", limit_question: "ስለ ገደቤ ወይም ዑደቴ ጥያቄ",
  account_help: "በመለያዬ ላይ ችግር አለ", other_issue: "ሌላ ነገር",
};
const quickOm: Dict = {
  paid_not_credited: "Kaffaleera garuu balansiin koo hin jijjiirame", deposit_rejected: "Galchaan koo didameera", wrong_amount: "Hanga dogoggoraa galmeeffameera", agent_silent: "Eejjentiin koo hin deebisu",
  wd_pending_long: "Baasiin koo yeroo dheeraaf eegaa jira", wd_rejected: "Baasiin koo didameera", wd_not_received: "Kaffalameera jedha garuu maallaqni hin ga'in", wd_wrong_amount: "Hanga dogoggoraa argadheera",
  coin_request_pending: "Gaaffiin santiimii koo ammallee eegaa jira", payment_method: "Karaa kaffaltii eejjentii irratti rakkoon jira", limit_question: "Gaaffii daangaa ykn marsaa koo",
  account_help: "Akkaawuntii koo irratti rakkoon jira", other_issue: "Wanti biraa",
};
export const quickLabel = (code: Code, q: string, fallback?: string): string => ({ en: quickEn, am: quickAm, om: quickOm }[code][q] ?? quickEn[q] ?? fallback ?? q);

/** Scripted bot lines are stored in English; every screen shows them in the viewer's language by key. */
const botEn: Dict = {
  greet: "Hi! I'm the support assistant. What do you need help with?",
  safety: "Staff will never ask for your password, PIN or one-time code. Never share them.",
  reopened: "Ticket reopened.",
  tip_deposit: "Tip: keep your payment receipt or screenshot and the transaction ID ready. Your agent confirms deposits after checking the payment.",
  tip_withdrawal: "Tip: Account > History shows whether your withdrawal is pending, paid or rejected.",
  tip_agent_coin: "Agent coin and payment questions are answered by your agent or the support team.",
  queued: "Thanks! Ticket #{n} is in the support queue. You can add more details here.",
  queued_agent: "Thanks! Ticket #{n} is with your agent. You can add more details here.",
  status_open: "Ticket status: Open", status_in_review: "Ticket status: In review", status_resolved: "Ticket status: Resolved", status_escalated: "Ticket status: Escalated to the support team",
};
const botAm: Dict = {
  greet: "ሰላም! እኔ የድጋፍ ረዳት ነኝ። በምን ልርዳዎት?",
  safety: "ሠራተኞች የይለፍ ቃልዎን፣ ፒንዎን ወይም የአንድ ጊዜ ኮድዎን በፍጹም አይጠይቁም። በጭራሽ አያጋሩ።",
  reopened: "ትኬቱ እንደገና ተከፍቷል።",
  tip_deposit: "ምክር፦ የክፍያ ደረሰኝዎን ወይም ስክሪንሾትዎን እና የግብይት ቁጥሩን ያዘጋጁ። ወኪልዎ ክፍያውን ካረጋገጠ በኋላ ገንዘብ ማስገባቱን ያረጋግጣል።",
  tip_withdrawal: "ምክር፦ መለያ > ታሪክ ገንዘብ ማውጣትዎ በመጠባበቅ ላይ፣ የተከፈለ ወይም ውድቅ መሆኑን ያሳያል።",
  tip_agent_coin: "የወኪል ሳንቲም እና የክፍያ ጥያቄዎችን ወኪልዎ ወይም የድጋፍ ቡድኑ ይመልሳል።",
  queued: "እናመሰግናለን! ትኬት #{n} በድጋፍ ወረፋ ውስጥ ነው። እዚህ ተጨማሪ ዝርዝር ማከል ይችላሉ።",
  queued_agent: "እናመሰግናለን! ትኬት #{n} ከወኪልዎ ጋር ነው። እዚህ ተጨማሪ ዝርዝር ማከል ይችላሉ።",
  status_open: "የትኬት ሁኔታ፦ ክፍት", status_in_review: "የትኬት ሁኔታ፦ በግምገማ ላይ", status_resolved: "የትኬት ሁኔታ፦ ተፈትቷል", status_escalated: "የትኬት ሁኔታ፦ ወደ ድጋፍ ቡድን ተልኳል",
};
const botOm: Dict = {
  greet: "Akkam! Ani gargaaraa deeggarsaati. Maal irratti isin gargaaruu?",
  safety: "Hojjettoonni jecha darbii, PIN ykn koodii al-tokkoo gonkumaa hin gaafatan. Gonkumaa hin qooduun.",
  reopened: "Tikeetiin deebi'ee banameera.",
  tip_deposit: "Gorsa: ragaa kaffaltii ykn suuraa isaa fi lakkoofsa daldalaa qophaa'aa. Eejjentiin keessan erga kaffaltii mirkaneessee booda galchaa mirkaneessa.",
  tip_withdrawal: "Gorsa: Akkaawuntii > Seenaan baasiin keessan eegaa jiraachuu, kaffalamuu ykn didamuu isaa agarsiisa.",
  tip_agent_coin: "Gaaffii santiimii eejjentii fi kaffaltii eejjentiin keessan ykn garee deeggarsaa deebisa.",
  queued: "Galatoomaa! Tikeetiin #{n} tarree deeggarsaa keessa jira. Asitti bal'ina dabalachuu dandeessu.",
  queued_agent: "Galatoomaa! Tikeetiin #{n} eejjentii keessan bira jira. Asitti bal'ina dabalachuu dandeessu.",
  status_open: "Haala tikeetii: Banaa", status_in_review: "Haala tikeetii: Ilaalamaa jira", status_resolved: "Haala tikeetii: Furameera", status_escalated: "Haala tikeetii: Gara garee deeggarsaatti ergameera",
};
export function botText(code: Code, key: string | null, fallback: string, meta?: { ticket?: number } | null): string {
  if (!key) return fallback;
  const d = { en: botEn, am: botAm, om: botOm }[code];
  const raw = d[key] ?? botEn[key];
  if (!raw) return fallback;
  return raw.replace("{n}", String(meta?.ticket ?? ""));
}

/** Same normalisation as the server (services/api/src/support/bot.ts) so the customer gets instant feedback. */
export const normalizeReference = (v: string): string | null => {
  const s = v.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length >= 4 && s.length <= 64 ? s : null;
};
export const parseAmount = (v: string): number | null => {
  const s = v.trim().replace(/,/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 100_000_000 ? n : null;
};
/** Server error codes of the support API -> a sentence in the viewer's language. */
export const errorText = (code: Code, e: any, fallback: string): string => {
  const c = String(e?.code ?? "");
  const map: Record<string, string> = { too_many_open: "tooManyOpen", too_many_today: "tooManyToday", bad_reference: "badRef", bad_amount: "badAmount", summary_required: "summaryRequired" };
  return map[c] ? tr(code, map[c]) : fallback;
};
