"use client";
import type { Lang } from "./types";
import VerifyRound from "./VerifyRound";
import { JOKER, cardIndex, type PokerCard } from "./pokerRules";

// Shared pieces of the two poker screens. 2G / EDGE: no images, no icon fonts, no animation loops. A card is a button drawn
// with text (rank + suit glyph) and CSS, so it costs a few bytes and stays sharp at any size from 320px up.

const SUITS = ["♠", "♥", "♦", "♣"]; // spades, hearts, diamonds, clubs (server suit order 0..3)
const SUIT_NAMES = ["spades", "hearts", "diamonds", "clubs"];
const RANK_NAMES: Record<number, string> = { 11: "J", 12: "Q", 13: "K", 14: "A" };
export const rankText = (c: PokerCard): string => (c.joker ? "JK" : RANK_NAMES[c.rank] ?? String(c.rank));
export const cardName = (c: PokerCard): string => (c.joker ? "Joker" : `${rankText(c)} ${SUIT_NAMES[c.suit]}`);
export const idxOf = (c: PokerCard): number => cardIndex(c);
export const isJoker = (c: PokerCard): boolean => cardIndex(c) === JOKER;

/** Hand names the server sends (snake_case) in English and Amharic. */
export const HAND_NAMES: Record<Lang, Record<string, string>> = {
  en: {
    high_card: "High card", pair: "Pair", two_pair: "Two pair", three_of_a_kind: "Three of a kind", straight: "Straight", flush: "Flush",
    full_house: "Full house", four_of_a_kind: "Four of a kind", straight_flush: "Straight flush", royal_flush: "Royal flush", five_aces: "Five aces",
  },
  am: {
    high_card: "ከፍተኛ ካርድ", pair: "ጥንድ", two_pair: "ሁለት ጥንድ", three_of_a_kind: "ሦስት ተመሳሳይ", straight: "ተከታታይ", flush: "ተመሳሳይ ምልክት",
    full_house: "ሙሉ ቤት", four_of_a_kind: "አራት ተመሳሳይ", straight_flush: "ተከታታይ ተመሳሳይ ምልክት", royal_flush: "ሮያል ፍላሽ", five_aces: "አምስት ኤሴ",
  },
};
export const handName = (key: string | undefined, lang: Lang): string => (key ? HAND_NAMES[lang][key] ?? key.replace(/_/g, " ") : "");

export function PlayingCard({ card, selected, dim, onClick, label, small }: {
  card: PokerCard | null; selected?: boolean; dim?: boolean; onClick?: () => void; label?: string; small?: boolean;
}) {
  const red = !!card && !card.joker && (card.suit === 1 || card.suit === 2);
  const cls = "pk-card" + (card ? "" : " back") + (red ? " red" : "") + (selected ? " sel" : "") + (dim ? " dim" : "") + (small ? " sm" : "") + (card?.joker ? " joker" : "");
  const inner = card ? (
    <>
      <span className="pk-r">{rankText(card)}</span>
      <span className="pk-s">{card.joker ? "★" : SUITS[card.suit]}</span>
    </>
  ) : (
    <span className="pk-s" aria-hidden="true">?</span>
  );
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-pressed={!!selected} aria-label={label}>{inner}</button>
  ) : (
    <span className={cls} role="img" aria-label={label ?? (card ? "card" : "face-down card")}>{inner}</span>
  );
}

const FAIR = {
  en: { details: "Round details", roundId: "Round ID", seedHash: "Seed hash", seed: "Revealed seed", note: "The deck is fixed by the seed hash before you decide. After the hand you can verify it." },
  am: { details: "የዙር ዝርዝር", roundId: "የዙር መለያ", seedHash: "የዘር ሃሽ", seed: "የተገለጠ ዘር", note: "ካርዶቹ ከእርስዎ ውሳኔ በፊት በዘር ሃሽ ተወስነዋል። ከእጁ በኋላ ማረጋገጥ ይችላሉ።" },
};

/** Round ID + seed hash (always) and the Verify fairness button (once the hand is settled). */
export function PokerFair({ roundId, seedHash, seed, settled, lang }: { roundId: string; seedHash?: string; seed?: string; settled: boolean; lang: Lang }) {
  const s = FAIR[lang];
  return (
    <div className="pk-fair">
      <details>
        <summary className="muted">{s.details}</summary>
        <div className="pk-ids">
          <div><b>{s.roundId}:</b> {roundId}</div>
          {seedHash && <div><b>{s.seedHash}:</b> {seedHash}</div>}
          {settled && seed && <div><b>{s.seed}:</b> {seed}</div>}
          <div className="muted">{s.note}</div>
        </div>
      </details>
      {settled && <VerifyRound key={roundId} roundId={roundId} lang={lang} />}
    </div>
  );
}

export const POKER_CSS = `
.pk-logo{display:block;margin:0 auto 8px;width:120px;height:120px;max-width:40vw;max-height:40vw;object-fit:contain;filter:drop-shadow(0 3px 8px rgba(0,0,0,.55))}
.pk-logo-fb{margin:0 auto 8px;width:max-content;max-width:100%;padding:6px 14px;border-radius:999px;border:1px solid #d4af37;color:#f5d36b;background:#14110a;font-weight:800;letter-spacing:.12em;font-size:13px;text-align:center}
.pk-table{padding:10px;border-radius:16px;margin-bottom:8px;background:linear-gradient(160deg,#0f3b2a,#0b2a3a);border:1px solid #1e6a4c;box-shadow:inset 0 2px 12px rgba(0,0,0,.45)}
.pk-sec{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#a7e3c8;margin:4px 0}
.pk-sec small{font-weight:600;letter-spacing:0;text-transform:none;opacity:.85;margin-left:6px}
.pk-cards{display:flex;flex-wrap:wrap;justify-content:center;gap:5px;margin-bottom:6px;min-height:60px}
.pk-card{position:relative;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:clamp(42px,15vw,58px);aspect-ratio:5/7;padding:0;border-radius:7px;border:1px solid #c7ccd9;background:#fbfbfd;color:#14182b;font-weight:800;line-height:1;-webkit-tap-highlight-color:transparent;font-variant-numeric:tabular-nums}
button.pk-card{cursor:pointer}
button.pk-card:focus-visible{outline:2px solid var(--zx-gold,#f5b718);outline-offset:2px}
.pk-card.red{color:#c8203a}
.pk-card .pk-r{font-size:clamp(14px,4.6vw,19px)}
.pk-card .pk-s{font-size:clamp(15px,5vw,21px)}
.pk-card.joker{color:#7a3ec9;background:#f4ecff}
.pk-card.back{background:repeating-linear-gradient(45deg,#2b3a8c,#2b3a8c 5px,#3a4cb4 5px,#3a4cb4 10px);border-color:#8fa0ff;color:#c9d2ff}
.pk-card.sel{box-shadow:0 0 0 2px var(--zx-gold,#f5b718),0 0 10px rgba(245,183,24,.6);transform:translateY(-3px)}
.pk-card.dim{opacity:.5}
.pk-card.sm{width:clamp(34px,11vw,46px)}
.pk-zone{padding:6px;border-radius:12px;background:rgba(0,0,0,.22);border:1px dashed rgba(255,255,255,.18);margin-bottom:8px}
.pk-zone.bad{border-color:#ff6b7a;background:rgba(255,107,122,.12)}
.pk-zone.good{border-color:#2ee59d}
.pk-hand{text-align:center;font-size:12px;font-weight:700;color:#fff;min-height:16px}
.pk-msg{margin:6px 0;font-size:13px;text-align:center}
.pk-msg.bad{color:#ff8a96}
.pk-msg.ok{color:#2ee59d}
.pk-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0 10px}
.pk-stats>div{padding:6px 4px;border-radius:10px;text-align:center;background:var(--zx-panel2,#182340);border:1px solid var(--zx-line,#243356);min-width:0}
.pk-stats .zx-k{display:block;font-size:10px}
.pk-stats b{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis}
.pk-stats b.on{color:var(--zx-em,#2ee59d)}
.pk-row{display:flex;gap:8px;margin-bottom:8px}
.pk-row>button{flex:1;min-width:0}
.pk-sum{font-size:13px;margin:4px 0 8px}
.pk-sum div{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-bottom:1px solid rgba(255,255,255,.07)}
.pk-ids{font-size:11px;word-break:break-all;margin-top:6px}
.pk-ids div{margin-bottom:3px}
.pk-fair{margin-top:6px}
`;
