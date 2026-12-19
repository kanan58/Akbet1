"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { newKey } from "../../ui";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, money } from "./zxkit";
import { hand3, tcName, cardIndex } from "./pokerRules";
import { PlayingCard, PokerFair, POKER_CSS, cardName, handName } from "./pokerKit";
import "./zx.css";

// Three Card Poker against the house. POST /games/three_card_poker/deal (ante) -> /play (a second bet equal to the ante) or /fold.
// Everything on screen comes from the server: your cards from the open round, the dealer's cards, the hands, the result and the
// payout from the settled round. The client only names your hand while you decide. The dealer's cards stay face down until the
// server settles the hand. A round left open is auto-folded by the server and comes back through /games/active (resume).

const GAME = "three_card_poker";

const TEXT = {
  en: {
    title: "Three Card Poker", dealer: "Dealer", you: "You", ante: "Ante", playBet: "Play bet", win: "Win",
    deal: "Deal", newHand: "New hand", play: "Play", fold: "Fold", dealing: "Dealing...",
    hint: "Set your Ante above, then Deal. You see your 3 cards, then Play (a second bet equal to your Ante) or Fold.",
    decide: "Your hand", playCost: "Play adds another", foldNote: "Fold gives up your Ante.",
    rules: "The dealer needs Queen-high to qualify. Ante bonus is paid when you play: straight, three of a kind, straight flush.",
    needTwo: "Deal needs your Ante and a Play bet of the same size.",
    result: { fold: "You folded. Ante lost.", dealer_not_qualified: "Dealer does not qualify. Ante pays, Play bet returned.", win: "You beat the dealer. Ante and Play pay.", tie: "Tie. Both bets returned.", lose: "Dealer wins. Ante and Play lost." } as Record<string, string>,
    youHold: "You", dealerHolds: "Dealer", qualifies: "Dealer qualifies", yes: "Yes", no: "No", bonus: "Ante bonus", totalBet: "Total bet", paid: "Paid", multiplier: "Multiplier",
    payTable: "Pays", winPays: "Win returns", bonusPays: "Ante bonus",
  },
  am: {
    title: "ሶስት ካርድ ፖከር", dealer: "አከፋፋይ", you: "እርስዎ", ante: "ማስያዣ", playBet: "የመጫወቻ ውርርድ", win: "ሽልማት",
    deal: "አከፋፍል", newHand: "አዲስ እጅ", play: "ተጫወት", fold: "እጠፍ", dealing: "በማከፋፈል ላይ...",
    hint: "ከላይ ማስያዣዎን ያዘጋጁ፣ ከዚያ ያከፋፍሉ። 3 ካርዶችዎን ያያሉ፣ ከዚያ ይጫወቱ (ከማስያዣዎ ጋር እኩል ሁለተኛ ውርርድ) ወይም ይታጠፉ።",
    decide: "የእርስዎ እጅ", playCost: "መጫወት ተጨማሪ", foldNote: "ማጠፍ ማስያዣዎን ያጣል።",
    rules: "አከፋፋዩ ለመመረጥ ቢያንስ የንግሥት ከፍተኛ ካርድ ያስፈልገዋል። በሚጫወቱበት ጊዜ የማስያዣ ጉርሻ ይከፈላል፦ ተከታታይ፣ ሦስት ተመሳሳይ፣ ተከታታይ ተመሳሳይ ምልክት።",
    needTwo: "ማከፋፈል ማስያዣዎን እና ተመሳሳይ መጠን ያለው የመጫወቻ ውርርድ ይፈልጋል።",
    result: { fold: "አጥፈዋል። ማስያዣው ጠፍቷል።", dealer_not_qualified: "አከፋፋዩ አልተመረጠም። ማስያዣው ይከፈላል፣ የመጫወቻ ውርርዱ ይመለሳል።", win: "አከፋፋዩን አሸንፈዋል። ማስያዣና መጫወቻ ይከፈላሉ።", tie: "አቻ። ሁለቱም ውርርዶች ይመለሳሉ።", lose: "አከፋፋዩ አሸንፏል። ማስያዣና መጫወቻ ጠፍተዋል።" } as Record<string, string>,
    youHold: "እርስዎ", dealerHolds: "አከፋፋይ", qualifies: "አከፋፋዩ ተመርጧል", yes: "አዎ", no: "አይ", bonus: "የማስያዣ ጉርሻ", totalBet: "ጠቅላላ ውርርድ", paid: "የተከፈለ", multiplier: "ብዜት",
    payTable: "ክፍያ", winPays: "ድል ይመልሳል", bonusPays: "የማስያዣ ጉርሻ",
  },
};

export default function ThreeCardPokerGame({ amount, busy, disabled, lang, lastOut, runBet, runAction, resume, onRoundUpdate, onSettled }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [logoFailed, setLogoFailed] = useState(false);
  const [hand, setHand] = useState<any>(null);   // open round as the server shows it (your cards only)
  const [res, setRes] = useState<any>(null);     // the settled round
  const [odds, setOdds] = useState<any>(null);
  const keys = useRef({ play: newKey(), fold: newKey() });

  useEffect(() => {
    let live = true;
    api(`/games/${GAME}/odds`).then((o: any) => { if (live) setOdds(o); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // Resume a hand left open (reload, lost connection): the hub hands us the open round from GET /games/active.
  useEffect(() => {
    if (resume?.game === GAME && resume.status === "open" && !hand && !res) setHand(resume);
  }, [resume]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!lastOut || lastOut.game !== GAME || busy) return;
    if (lastOut.status === "open") {
      if (hand?.roundId !== lastOut.roundId) { setHand(lastOut); setRes(null); }
    } else if (lastOut.roundId && res?.roundId !== lastOut.roundId && Array.isArray(lastOut.player)) {
      setRes(lastOut);
      setHand(null);
      onRoundUpdate?.("");
      onSettled?.();
      play(lastOut.status === "won" ? "win" : lastOut.status === "push" ? "push" : "lose");
      if (lastOut.status === "won") buzz([20, 30, 20]);
    }
  }, [lastOut, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const ante = hand ? Number(hand.bet) : res ? Number(res.ante ?? amount) : amount;
  const holds = hand ? handName(tcName(hand3(hand.cards.map(cardIndex))), lang) : "";

  const deal = () => {
    setRes(null);
    runBet(`/games/${GAME}/deal`, { amount });
  };
  const act = async (what: "play" | "fold") => {
    if (!hand || !runAction) return;
    const r = await runAction(`/games/${GAME}/${what}`, { roundId: hand.roundId, idempotencyKey: keys.current[what] });
    if (r) keys.current = { play: newKey(), fold: newKey() };   // a lost answer keeps the SAME key, so a retry can never charge twice
  };

  const tone = res ? (res.status === "won" ? "win" : res.status === "push" ? "push" : "lose") : "";
  const payoutNum = res ? Number(res.payout ?? 0) : 0;
  const bonus = res && res.decision === "play" ? Number(res.anteBonus ?? 0) : 0;

  return (
    <div className="zx pk">
      <style>{POKER_CSS}</style>
      <div className="zx-head"><span className="zx-tag">{s.title}</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {logoFailed ? (
          <div className="pk-logo-fb" role="img" aria-label="Three Card Poker">THREE CARD POKER</div>
        ) : (
          <img className="pk-logo" src="/images/three-card-poker.webp" alt="Three Card Poker" width={120} height={120} decoding="async" onError={() => setLogoFailed(true)} />
        )}
        {res && (
          <div className={"zx-banner " + tone} role="status">
            <span>{s.result[res.result] ?? res.result}{res.multiplier > 0 && <small>{res.multiplier}x</small>}</span>
            <span className="amt">{money(payoutNum)}</span>
          </div>
        )}

        <div className="pk-table">
          <div className="pk-sec">{s.dealer}{res && <small>{handName(res.dealerHand, lang)}</small>}</div>
          <div className="pk-cards">
            {res ? res.dealer.map((c: any, i: number) => <PlayingCard key={i} card={c} label={cardName(c)} dim={res.result === "fold"} />)
              : [0, 1, 2].map((i) => <PlayingCard key={i} card={null} />)}
          </div>

          <div className="pk-sec">{s.you}{res ? <small>{handName(res.playerHand, lang)}</small> : hand ? <small>{holds}</small> : null}</div>
          <div className="pk-cards">
            {res ? res.player.map((c: any, i: number) => <PlayingCard key={i} card={c} label={cardName(c)} />)
              : hand ? hand.cards.map((c: any, i: number) => <PlayingCard key={i} card={c} label={cardName(c)} />)
              : [0, 1, 2].map((i) => <PlayingCard key={i} card={null} />)}
          </div>
        </div>

        {hand && (
          <>
            <p className="pk-msg">{s.decide}: <b>{holds}</b> · {s.playCost} <b>{money(ante)}</b>. {s.foldNote}</p>
            <div className="pk-row">
              <button type="button" className="zx-cta" disabled={disabled || busy} onClick={() => act("play")}>{busy ? s.dealing : `${s.play} · ${money(ante)}`}</button>
              <button type="button" className="zx-ghost" disabled={disabled || busy} onClick={() => act("fold")}>{s.fold}</button>
            </div>
          </>
        )}

        {res && (
          <div className="pk-sum">
            <div><span>{s.youHold}</span><b>{handName(res.playerHand, lang)}</b></div>
            <div><span>{s.dealerHolds}</span><b>{handName(res.dealerHand, lang)}</b></div>
            {res.decision === "play" && <div><span>{s.qualifies}</span><b>{res.dealerQualifies ? s.yes : s.no}</b></div>}
            {bonus > 0 && <div><span>{s.bonus}</span><b>{bonus}x</b></div>}
            <div><span>{s.totalBet}</span><b>{money(Number(res.bet))}</b></div>
            <div><span>{s.paid}</span><b>{money(payoutNum)}</b></div>
          </div>
        )}

        <div className="pk-stats">
          <div><span className="zx-k">{s.ante}</span><b className="tabular">{money(ante)}</b></div>
          <div><span className="zx-k">{s.playBet}</span><b className="tabular">{money(ante)}</b></div>
          <div><span className="zx-k">{s.win}</span><b className={"tabular" + (payoutNum > 0 ? " on" : "")}>{money(payoutNum)}</b></div>
        </div>

        {!hand && (
          <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0)} onClick={deal}>
            ♠ {busy ? s.dealing : res ? s.newHand : s.deal}
          </button>
        )}

        {(hand || res) && (
          <PokerFair roundId={(hand ?? res).roundId} seedHash={(hand ?? res).seedHash ?? res?.proof?.seedHash} seed={res?.proof?.seed} settled={!!res} lang={lang} />
        )}

        <p className="zx-note">{!hand && !res ? s.hint : s.rules}</p>
        {odds && typeof odds.winMultiplier === "number" && (
          <p className="zx-note">{s.payTable}: {s.winPays} {odds.winMultiplier}x{odds.anteBonus ? ` · ${s.bonusPays}: ${handName("straight", lang)} +${odds.anteBonus.straight}x, ${handName("three_of_a_kind", lang)} +${odds.anteBonus.three_of_a_kind}x, ${handName("straight_flush", lang)} +${odds.anteBonus.straight_flush}x` : ""}</p>
        )}
        {!hand && <p className="zx-note">{s.needTwo}</p>}
      </div>
    </div>
  );
}
