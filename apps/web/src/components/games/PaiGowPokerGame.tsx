"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { newKey } from "../../ui";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, money } from "./zxkit";
import { cardIndex, houseWay, isLegalSplit, pgName, splitByLow, value2, value5 } from "./pokerRules";
import { PlayingCard, PokerFair, POKER_CSS, cardName, handName } from "./pokerKit";
import "./zx.css";

// Pai Gow Poker against the house. POST /games/pai_gow_poker/deal (bet) -> /set (your 2-card Low Hand, by card position 0-6),
// /house-way or /fold. The server deals the 7 + 7 cards, re-checks that your 5-card High Hand outranks your 2-card Low Hand,
// plays the dealer's hand the house way and settles. On screen: tap cards to build the Low Hand, "House Way" fills the split
// for you (same rule as the server, copied in pokerRules.ts), and the client check only saves a wasted request. Win both hands
// to win, win one and lose one is a push, ties go to the dealer. A round left open is set the house way by the server.

const GAME = "pai_gow_poker";

const TEXT = {
  en: {
    title: "Pai Gow Poker", dealer: "Dealer", you: "You", bet: "Bet", win: "Win",
    deal: "Deal", newHand: "New hand", dealing: "Dealing...", setHand: "Set hand", houseWay: "House Way", fold: "Fold",
    high: "5-Card High Hand", low: "2-Card Low Hand", cards: "cards",
    hint: "Set your Bet above, then Deal. You get 7 cards: make a 5-card High Hand and a 2-card Low Hand.",
    tapLow: "Tap 2 cards to put them in the Low Hand. The other 5 are your High Hand.",
    tapMore: "Tap one more card for the Low Hand.", okSplit: "Ready. Tap Set hand.", foul: "The 5-card High Hand must outrank the 2-card Low Hand.",
    rules: "Win both hands to win. Win one and lose one is a push. Ties go to the dealer. House Way sets your hand the way the dealer does.",
    result: { fold: "You folded. Bet lost.", win: "You win both hands.", push: "Push. You won one hand and lost one. Bet returned.", lose: "You lose. The dealer wins." } as Record<string, string>,
    handResult: { win: "Won", lose: "Lost" } as Record<string, string>,
    youHold: "Your hands", dealerHolds: "Dealer's hands", highHand: "High", lowHand: "Low", totalBet: "Bet", paid: "Paid",
    payTable: "Pays", winPays: "Win returns",
  },
  am: {
    title: "ፓይ ጋው ፖከር", dealer: "አከፋፋይ", you: "እርስዎ", bet: "ውርርድ", win: "ሽልማት",
    deal: "አከፋፍል", newHand: "አዲስ እጅ", dealing: "በማከፋፈል ላይ...", setHand: "እጁን አዘጋጅ", houseWay: "የቤት መንገድ", fold: "እጠፍ",
    high: "5 ካርድ ከፍተኛ እጅ", low: "2 ካርድ ዝቅተኛ እጅ", cards: "ካርዶች",
    hint: "ከላይ ውርርድዎን ያዘጋጁ፣ ከዚያ ያከፋፍሉ። 7 ካርዶች ያገኛሉ፦ 5 ካርድ ከፍተኛ እጅ እና 2 ካርድ ዝቅተኛ እጅ ይስሩ።",
    tapLow: "ለዝቅተኛ እጅ 2 ካርዶችን ይንኩ። የቀሩት 5 ከፍተኛ እጅዎ ናቸው።",
    tapMore: "ለዝቅተኛ እጅ አንድ ተጨማሪ ካርድ ይንኩ።", okSplit: "ዝግጁ ነው። እጁን አዘጋጅ ይንኩ።", foul: "5 ካርድ ከፍተኛ እጅ ከ2 ካርድ ዝቅተኛ እጅ መብለጥ አለበት።",
    rules: "ሁለቱንም እጆች ካሸነፉ ያሸንፋሉ። አንዱን አሸንፎ አንዱን መሸነፍ አቻ ነው። እኩል ሲሆን አከፋፋዩ ያሸንፋል። የቤት መንገድ እጅዎን አከፋፋዩ እንደሚያደርገው ያዘጋጃል።",
    result: { fold: "አጥፈዋል። ውርርዱ ጠፍቷል።", win: "ሁለቱንም እጆች አሸንፈዋል።", push: "አቻ። አንዱን አሸንፈው አንዱን ተሸንፈዋል። ውርርዱ ይመለሳል።", lose: "ተሸንፈዋል። አከፋፋዩ አሸንፏል።" } as Record<string, string>,
    handResult: { win: "አሸነፉ", lose: "ተሸነፉ" } as Record<string, string>,
    youHold: "የእርስዎ እጆች", dealerHolds: "የአከፋፋዩ እጆች", highHand: "ከፍተኛ", lowHand: "ዝቅተኛ", totalBet: "ውርርድ", paid: "የተከፈለ",
    payTable: "ክፍያ", winPays: "ድል ይመልሳል",
  },
};

export default function PaiGowPokerGame({ amount, busy, disabled, lang, lastOut, runBet, runAction, resume, onRoundUpdate, onSettled }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [hand, setHand] = useState<any>(null);   // open round (your 7 cards)
  const [res, setRes] = useState<any>(null);     // settled round
  const [low, setLow] = useState<number[]>([]);  // positions (0-6) of the cards in the Low Hand, oldest first
  const [odds, setOdds] = useState<any>(null);
  const keys = useRef({ set: newKey(), fold: newKey() });
  // a soft tap when a request starts (same as Scratch and the other games)
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    api(`/games/${GAME}/odds`).then((o: any) => { if (live) setOdds(o); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (resume?.game === GAME && resume.status === "open" && !hand && !res) { setHand(resume); setLow([]); }
  }, [resume]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!lastOut || lastOut.game !== GAME || busy) return;
    if (lastOut.status === "open") {
      if (hand?.roundId !== lastOut.roundId) { setHand(lastOut); setRes(null); setLow([]); play("tick", 0); } // cards dealt
    } else if (lastOut.roundId && res?.roundId !== lastOut.roundId && lastOut.dealerSplit) {
      setRes(lastOut);
      setHand(null);
      onRoundUpdate?.("");
      onSettled?.();
      play(lastOut.status === "won" ? "win" : lastOut.status === "push" ? "push" : "lose");
      if (lastOut.status === "won") buzz([20, 30, 20]);
    }
  }, [lastOut, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const cards: any[] = hand ? hand.cards : [];
  const ints: number[] = cards.map(cardIndex);

  // tap a card: into the Low Hand (a third tap replaces the oldest one), or back out of it
  const tap = (i: number) => {
    if (busy) return;
    play("tick", low.length);
    setLow((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : cur.length < 2 ? [...cur, i] : [cur[1]!, i]));
  };

  // client-side copy of the server rule: High must outrank Low
  const split = hand && low.length === 2 ? splitByLow(ints, low) : null;
  const legal = split ? isLegalSplit(split) : false;
  const highName = split ? handName(pgName(value5(split.high)), lang) : "";
  const lowName = split ? handName(pgName(value2(split.low)), lang) : "";

  const houseWayFill = () => {
    if (!hand || busy) return;
    const hw = houseWay(ints);
    play("tap");
    setLow(hw.low.map((c) => ints.indexOf(c)).sort((a, b) => a - b));
  };

  const deal = () => {
    setRes(null);
    setLow([]);
    runBet(`/games/${GAME}/deal`, { amount });
  };
  const setHandNow = async () => {
    if (!hand || !runAction || low.length !== 2 || !legal) return;
    const r = await runAction(`/games/${GAME}/set`, { roundId: hand.roundId, low: [...low].sort((a, b) => a - b), idempotencyKey: keys.current.set });
    if (r) keys.current = { set: newKey(), fold: newKey() };
  };
  const fold = async () => {
    if (!hand || !runAction) return;
    const r = await runAction(`/games/${GAME}/fold`, { roundId: hand.roundId, idempotencyKey: keys.current.fold });
    if (r) keys.current = { set: newKey(), fold: newKey() };
  };

  const bet = hand ? Number(hand.bet) : res ? Number(res.bet) : amount;
  const tone = res ? (res.status === "won" ? "win" : res.status === "push" ? "push" : "lose") : "";
  const payoutNum = res ? Number(res.payout ?? 0) : 0;
  const lowCards = low.map((i) => ({ c: cards[i], i }));
  const highCards = cards.map((c, i) => ({ c, i })).filter((x) => !low.includes(x.i));
  const verdict = !hand ? "" : low.length === 0 ? s.tapLow : low.length === 1 ? s.tapMore : legal ? s.okSplit : s.foul;

  const Row = ({ list, dim }: { list: any[]; dim?: boolean }) => (
    <div className="pk-cards">{list.map((c, i) => <PlayingCard key={i} card={c} dim={dim} small label={cardName(c)} />)}</div>
  );

  return (
    <div className="zx pk">
      <style>{POKER_CSS}</style>
      <div className="zx-head"><span className="zx-tag">{s.title}</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {res && (
          <div className={"zx-banner " + tone} role="status">
            <span>{s.result[res.result] ?? res.result}{res.multiplier > 0 && <small>{res.multiplier}x</small>}</span>
            <span className="amt">{money(payoutNum)}</span>
          </div>
        )}

        <div className="pk-table">
          {res ? (
            <>
              <div className="pk-sec">{s.dealerHolds}</div>
              <div className="pk-sec"><small>{s.highHand}: {handName(res.dealerSplit.highHand, lang)}</small></div>
              <Row list={res.dealerSplit.high} />
              <div className="pk-sec"><small>{s.lowHand}: {handName(res.dealerSplit.lowHand, lang)}</small></div>
              <Row list={res.dealerSplit.low} />
              {res.playerSplit ? (
                <>
                  <div className="pk-sec">{s.youHold}</div>
                  <div className="pk-sec"><small>{s.highHand}: {handName(res.playerSplit.highHand, lang)} · {s.handResult[res.highResult] ?? res.highResult}</small></div>
                  <Row list={res.playerSplit.high} />
                  <div className="pk-sec"><small>{s.lowHand}: {handName(res.playerSplit.lowHand, lang)} · {s.handResult[res.lowResult] ?? res.lowResult}</small></div>
                  <Row list={res.playerSplit.low} />
                </>
              ) : (
                <>
                  <div className="pk-sec">{s.you}</div>
                  <Row list={res.player} dim />
                </>
              )}
            </>
          ) : hand ? (
            <>
              <div className="pk-sec">{s.dealer}</div>
              <div className="pk-cards">{[0, 1, 2, 3, 4, 5, 6].map((i) => <PlayingCard key={i} card={null} small />)}</div>
              <div className="pk-sec">{s.high}<small>{highCards.length}/5 {s.cards}</small>{split && <small>{highName}</small>}</div>
              <div className={"pk-zone" + (split ? (legal ? " good" : " bad") : "")}>
                <div className="pk-cards">
                  {highCards.map(({ c, i }) => <PlayingCard key={i} card={c} onClick={() => tap(i)} label={cardName(c)} />)}
                </div>
              </div>
              <div className="pk-sec">{s.low}<small>{lowCards.length}/2 {s.cards}</small>{split && <small>{lowName}</small>}</div>
              <div className={"pk-zone" + (split ? (legal ? " good" : " bad") : "")}>
                <div className="pk-cards">
                  {lowCards.length === 0 && <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>{s.tapLow}</span>}
                  {lowCards.map(({ c, i }) => <PlayingCard key={i} card={c} selected onClick={() => tap(i)} label={cardName(c)} />)}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="pk-sec">{s.dealer}</div>
              <div className="pk-cards">{[0, 1, 2, 3, 4, 5, 6].map((i) => <PlayingCard key={i} card={null} small />)}</div>
              <div className="pk-sec">{s.you}</div>
              <div className="pk-cards">{[0, 1, 2, 3, 4, 5, 6].map((i) => <PlayingCard key={i} card={null} small />)}</div>
            </>
          )}
        </div>

        {hand && (
          <>
            <p className={"pk-msg" + (low.length === 2 ? (legal ? " ok" : " bad") : "")} role="status">{verdict}</p>
            <div className="pk-row">
              <button type="button" className="zx-ghost" disabled={disabled || busy} onClick={houseWayFill}>{s.houseWay}</button>
              <button type="button" className="zx-cta" disabled={disabled || busy || low.length !== 2 || !legal} onClick={setHandNow}>{busy ? s.dealing : s.setHand}</button>
            </div>
            <button type="button" className="zx-ghost" style={{ marginBottom: 8 }} disabled={disabled || busy} onClick={fold}>{s.fold}</button>
          </>
        )}

        {res && (
          <div className="pk-sum">
            <div><span>{s.totalBet}</span><b>{money(Number(res.bet))}</b></div>
            <div><span>{s.paid}</span><b>{money(payoutNum)}</b></div>
          </div>
        )}

        <div className="pk-stats">
          <div><span className="zx-k">{s.bet}</span><b className="tabular">{money(bet)}</b></div>
          <div><span className="zx-k">{s.win}</span><b className={"tabular" + (payoutNum > 0 ? " on" : "")}>{money(payoutNum)}</b></div>
          <div><span className="zx-k">{s.payTable}</span><b className="tabular">{odds && typeof odds.winMultiplier === "number" ? `${odds.winMultiplier}x` : "—"}</b></div>
        </div>

        {!hand && (
          <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0)} onClick={deal}>
            🎴 {busy ? s.dealing : res ? s.newHand : s.deal}
          </button>
        )}

        {(hand || res) && (
          <PokerFair roundId={(hand ?? res).roundId} seedHash={(hand ?? res).seedHash ?? res?.proof?.seedHash} seed={res?.proof?.seed} settled={!!res} lang={lang} />
        )}

        <p className="zx-note">{!hand && !res ? s.hint : s.rules}</p>
      </div>
    </div>
  );
}
