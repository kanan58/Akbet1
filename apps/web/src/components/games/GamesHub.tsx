"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { friendly } from "../../lib/authErrors";
import { diceSummary } from "./diceInfo";
import BetChips from "../BetChips";
import VerifyRound, { canVerify } from "./VerifyRound";
import {
  AmountPresets,
  Badge,
  CustomerShell,
  EmptyState,
  LangSwitch,
  LoadingState,
  StatusBadge,
  StatusNotice,
  ThemeSwitch,
  fmt,
  logout,
  newKey,
  post,
  useGuard,
  useLang,
} from "../../ui";

const GameLoading = () => <LoadingState message="..." />;
const MultiHot5Game = dynamic(() => import("./MultiHot5Game"), { ssr: false, loading: GameLoading });
const DiceGame = dynamic(() => import("./DiceGame"), { ssr: false, loading: GameLoading });
const CoinflipGame = dynamic(() => import("./CoinflipGame"), { ssr: false, loading: GameLoading });
const WheelGame = dynamic(() => import("./WheelGame"), { ssr: false, loading: GameLoading });
const PlinkoGame = dynamic(() => import("./PlinkoGame"), { ssr: false, loading: GameLoading });
const CrashGame = dynamic(() => import("./CrashGame"), { ssr: false, loading: GameLoading });
const MinesGame = dynamic(() => import("./MinesGame"), { ssr: false, loading: GameLoading });
const LimboGame = dynamic(() => import("./LimboGame"), { ssr: false, loading: GameLoading });
const HiLoGame = dynamic(() => import("./HiLoGame"), { ssr: false, loading: GameLoading });
const RpsGame = dynamic(() => import("./RpsGame"), { ssr: false, loading: GameLoading });
const KenoGame = dynamic(() => import("./KenoGame"), { ssr: false, loading: GameLoading });
const TowerGame = dynamic(() => import("./TowerGame"), { ssr: false, loading: GameLoading });
const StairsGame = dynamic(() => import("./StairsGame"), { ssr: false, loading: GameLoading });
const ScratchGame = dynamic(() => import("./ScratchGame"), { ssr: false, loading: GameLoading });
const RequestCoinsModal = dynamic(() => import("../RequestCoinsModal"), { ssr: false });

const GAMES = [
  ["multi-hot-5", "🔥"],
  ["dice", "🎲"],
  ["coinflip", "🪙"],
  ["wheel", "🎡"],
  ["plinko", "🔵"],
  ["crash", "🚀"],
  ["mines", "💣"],
  ["limbo", "📈"],
  ["hilo", "🃏"],
  ["rps", "✊"],
  ["keno", "🎯"],
  ["tower", "🏰"],
  ["stairs", "🪜"],
  ["scratch", "🎟️"],
] as const;

// Names of the quick games (the older games take their names from the shared dictionary).
const GAME_LABELS: Record<"en" | "am", Record<string, string>> = {
  en: { keno: "Keno", tower: "Tower", stairs: "Stairs", scratch: "Scratch" },
  am: { keno: "ኬኖ", tower: "ግንብ", stairs: "ደረጃ", scratch: "ጭረት" },
};

const L: Record<"en" | "am", Record<string, string>> = {
  en: {
    noApi: "API URL is missing or points to localhost. Set NEXT_PUBLIC_API_URL to your deployed API URL and redeploy.",
    noCoins: "Not enough coins for this stake.", enterBet: "Enter a bet amount.",
    rolled: "Rolled", result: "Result", landed: "Landed on", slot: "Slot", linesHit: "Winning lines",
    win: "🎉 You won", pushMsg: "Break-even push (1.00x)", back: "Returned", none: "No win this time",
    cashed: "Cashed out", crashed: "Crashed at", boom: "Boom! You hit a mine", safe: "Safe!", cleared: "All safe tiles found!",
    opened: "opened", details: "Round proof & details", loadBal: "Could not load your balance",
    noHistory: "No completed rounds yet.", seedHash: "Seed Hash", seed: "Revealed Seed", hmac: "HMAC", rtp: "RTP Used",
    coinsLabel: "coins", allGames: "All games", cards: "Cards", winsLbl: "Wins",
    hits: "Hits", climbed: "Climbed", busted: "Busted — no win",
  },
  am: {
    noApi: "የAPI አድራሻው ባዶ ነው ወይም localhost ላይ ነው። NEXT_PUBLIC_API_URL አስገብተው እንደገና ያስጀምሩ።",
    noCoins: "ለዚህ ውርርድ በቂ ሳንቲም የለም።", enterBet: "የውርርድ መጠን ያስገቡ።",
    rolled: "የወጣው", result: "ውጤት", landed: "የደረሰው", slot: "ቦታ", linesHit: "የአሸናፊ መስመሮች",
    win: "🎉 አሸንፈዋል", pushMsg: "እኩል ተመላሽ (1.00x)", back: "ተመልሷል", none: "በዚህ ጊዜ አላሸነፉም",
    cashed: "ተቀብለዋል", crashed: "የተከሰከሰው በ", boom: "ፈንጂ ነካችሁ!", safe: "ደህና!", cleared: "ሁሉም ደህና ሳጥኖች ተገኝተዋል!",
    opened: "ተከፍቷል", details: "የዙር ማረጋገጫ እና ዝርዝር", loadBal: "ቀሪ ሂሳብዎን መጫን አልተቻለም",
    noHistory: "እስካሁን የተጠናቀቁ ዙሮች የሉም።", seedHash: "የዘር ሃሽ", seed: "የተገለጠ ዘር", hmac: "HMAC", rtp: "ጥቅም ላይ የዋለ RTP",
    coinsLabel: "ሳንቲም", allGames: "ሁሉም ጨዋታዎች", cards: "ካርዶች", winsLbl: "ድሎች",
    hits: "ግጥሚያ", climbed: "የወጡት", busted: "ወድቀዋል — አላሸነፉም",
  },
};

export default function GamesHub({ initialGame = "multi-hot-5", dedicated = false }: { initialGame?: string; dedicated?: boolean }) {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const gname = (g: string) => GAME_LABELS[lang][g] ?? t(g);
  const [game, setGame] = useState(initialGame);
  const [amount, setAmount] = useState(10);
  const [mineCount, setMineCount] = useState(3);
  const [round, setRound] = useState("");
  const [opened, setOpened] = useState<number[]>([]);
  const [mines, setMines] = useState<number[]>([]);
  const [minesInfo, setMinesInfo] = useState<{ multiplier: number; next: number } | null>(null);
  const [hilo, setHilo] = useState<any>(null);          // open Hi-Lo round (server view) or null
  const [resume, setResume] = useState<any>(null);      // open Tower / Stairs round from /games/active
  const [crashInfo, setCrashInfo] = useState<{ roundId: string; startedAt: number; growth: number; offset: number } | null>(null);
  const [out, setOut] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [bal, setBal] = useState<string | null>(null);
  const [err, setErr] = useState<{ msg: string; noCoins?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [coinsModalOpen, setCoinsModalOpen] = useState(false);
  const lock = useRef(false);
  const gameRef = useRef(game);
  gameRef.current = game;
  const idemKeyRef = useRef<string>(newKey());

  const showErr = (e: any) => setErr({ msg: e?.status === 402 ? l.noCoins : friendly(e, lang), noCoins: e?.status === 402 });
  const loadBalance = () => api("/wallet").then((w) => setBal(String(w.balance))).catch((e) => setErr({ msg: l.loadBal + ": " + friendly(e, lang) }));
  const loadHistory = () => api("/games/history?limit=10").then(setHistory).catch(() => {});

  const applyRound = (r: any) => {
    if (typeof r.bet === "number" && r.bet > 0) setAmount(r.bet); // resume with the stake the round was started with
    if (r.game === "mines") {
      setMinesInfo({ multiplier: r.multiplier, next: r.next });
      setOpened(r.picks);
      setMineCount(r.mines);
      setCrashInfo(null);
    } else if (r.game === "hilo") {
      setHilo(r);
      setCrashInfo(null);
    } else if (r.game === "tower" || r.game === "stairs") {
      setResume(r);
      setCrashInfo(null);
    } else {
      setCrashInfo({ roundId: r.roundId, startedAt: r.startedAt, growth: r.growth, offset: r.now - Date.now() });
    }
    setRound(r.roundId);
  };

  useEffect(() => {
    if (dedicated) return;
    const g = new URLSearchParams(location.search).get("g");
    if (g && GAMES.some(([id]) => id === g)) setGame(g);
  }, [dedicated]);

  useEffect(() => {
    if (!me || !API_CONFIGURED) return;
    loadBalance();
    loadHistory();
    if (dedicated) return;
    api("/games/active").then((rounds: any[]) => {
      const wanted = new URLSearchParams(location.search).get("g");
      const r = wanted ? rounds.find((x) => x.game === wanted) : rounds[0];
      if (!r) return;
      if (!wanted) setGame(r.game);
      applyRound(r);
    }).catch(showErr);
  }, [me, dedicated]);

  const run = async (fn: () => Promise<any>, opts?: { deferBalance?: boolean }) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      setErr(null);
      const r = await fn();
      setOut(r);
      // The slot and the scratch card show the new balance themselves once they are revealed (so the result is not spoiled early).
      if (r?.balance !== undefined && !opts?.deferBalance) setBal(String(r.balance));
      return r;
    } catch (e: any) {
      showErr(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const validBet = () => {
    if (!(amount > 0)) { setErr({ msg: l.enterBet }); return false; }
    if (bal !== null && Number(bal) < amount) {
      setErr({ msg: l.noCoins, noCoins: true });
      return false;
    }
    return true;
  };

  const setStake = (v: number) => {
    setAmount(v);
    setErr(null);
    idemKeyRef.current = newKey();
  };

  const runInstantBet = async (path: string, body: object) => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const deferred = path === "/games/multi-hot-5" || path === "/games/scratch";
    const res = await run(() => post(path, { ...body, idempotencyKey: key }), { deferBalance: deferred });
    if (res) {
      idemKeyRef.current = newKey();      // a lost answer keeps the SAME key, so a retry can never charge twice
      if (/\/start$/.test(path)) { if (res.roundId) setRound(res.roundId); } // Tower / Stairs: the round is open now
      else if (!deferred) loadHistory();
    }
    return res;
  };

  // Steps of an open Tower / Stairs round (pick / step / cashout). The component sends its own idempotency key for every step.
  const runAction = (path: string, body: object) => run(() => post(path, body));

  const startCrash = async () => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/crash/start", { amount, idempotencyKey: key }));
    if (r?.roundId) {
      idemKeyRef.current = newKey();
      setCrashInfo({ roundId: r.roundId, startedAt: r.startedAt, growth: r.growth, offset: r.now - Date.now() });
      setRound(r.roundId);
    }
  };

  const cashCrash = async () => {
    const r = await run(() => post("/games/crash/cashout", { roundId: round }));
    if (r) {
      setRound("");
      setCrashInfo(null);
      loadHistory();
    }
  };

  const onCrashStatusResolved = (s: any) => {
    setOut(s);
    if (!s.open) {
      setRound("");
      setCrashInfo(null);
      loadBalance();
      loadHistory();
    }
  };

  const startMines = async () => {
    if (!validBet()) return;
    setOpened([]);
    setMines([]);
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/mines/start", { amount, mines: mineCount, idempotencyKey: key }));
    if (r?.roundId) {
      idemKeyRef.current = newKey();
      setMinesInfo({ multiplier: 0, next: r.next });
      setRound(r.roundId);
    }
  };

  const cashMines = async () => {
    const r = await run(() => post("/games/mines/cashout", { roundId: round }));
    if (r?.mines) {
      setMines(r.mines);
      setRound("");
      setMinesInfo(null);
      loadHistory();
    }
  };

  const pickTile = async (i: number) => {
    const r = await run(() => post("/games/mines/pick", { roundId: round, tile: i }));
    if (!r) return;
    if (r.safe === false) {
      setMines(r.mines);
      setRound("");
      setMinesInfo(null);
      loadHistory();
      return;
    }
    setOpened((o) => [...o, i]);
    if (r.mines) {
      setMines(r.mines);
      setRound("");
      setMinesInfo(null);
      loadHistory();
    } else {
      setMinesInfo({ multiplier: r.multiplier, next: r.next });
    }
  };

  // Hi-Lo: every action returns the new server view. After an error the round is re-read from the server.
  const finishHilo = (r: any) => {
    if (r.status === "open") { setHilo(r); setRound(r.roundId); return; }
    setHilo(null);
    setRound("");
    loadHistory();
  };
  const syncHilo = () => api("/games/active").then((rounds: any[]) => {
    const r = rounds.find((x) => x.game === "hilo");
    if (r) { setHilo(r); setRound(r.roundId); } else { setHilo(null); setRound(""); }
  }).catch(() => {});

  const startHilo = async () => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/hilo/start", { amount, idempotencyKey: key }));
    if (r?.roundId) { idemKeyRef.current = newKey(); finishHilo(r); } else syncHilo();
  };
  const guessHilo = async (action: "higher" | "lower" | "equal" | "skip") => {
    const r = await run(() => post("/games/hilo/guess", { roundId: round, action, idempotencyKey: newKey() }));
    if (r?.roundId) finishHilo(r); else syncHilo();
  };
  const cashHilo = async () => {
    const r = await run(() => post("/games/hilo/cashout", { roundId: round, idempotencyKey: newKey() }));
    if (r?.roundId) finishHilo(r); else syncHilo();
  };

  const choose = (g: string) => {
    if (busy) return;
    setGame(g);
    setOut(null);
    setErr(null);
    setRound("");
    setOpened([]);
    setMines([]);
    setMinesInfo(null);
    setHilo(null);
    setCrashInfo(null);
    setResume(null);
    idemKeyRef.current = newKey();
    if (API_CONFIGURED && (g === "crash" || g === "mines" || g === "hilo" || g === "tower" || g === "stairs")) {
      api("/games/active").then((rounds: any[]) => {
        const r = rounds.find((x) => x.game === g);
        if (r && gameRef.current === g) applyRound(r);
      }).catch(showErr);
    }
  };

  if (!me) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  const headline = (o: any): string => {
    if (!o) return "";
    if (o.game === "tower" || o.game === "stairs") {
      if (o.end === "bust") return l.busted;
      if (o.push || o.status === "push") return `${l.pushMsg} — ${fmt(o.payout)}`;
      return `${l.cashed} ${fmt(o.payout)} (${o.multiplier}x)`;
    }
    if (o.game === "hilo" && o.status === "open") return `🃏 ${o.wins} · ${o.multiplier}x`;
    if (o.game === "mines" && o.safe === false) return l.boom;
    if (o.game === "mines" && o.safe === true && o.payout === undefined) return `${l.safe} ${o.picks} ${l.opened}, ${o.multiplier}x`;
    if (o.game === "mines" && o.safe === true) return `${l.cleared} ${fmt(o.payout)} (${o.multiplier}x)`;
    if (o.game === "crash") {
      if (o.status === "open") return `🚀 ${fmt(o.bet)}`;
      if (o.push || o.status === "push") return `${l.pushMsg} — ${fmt(o.payout)}`;
      return o.won ? `${l.cashed} ${fmt(o.payout)} (${o.multiplier}x)` : `${l.crashed} ${o.crashPoint}x`;
    }
    if (o.game === "mines") return o.push || o.status === "push" ? `${l.pushMsg} — ${fmt(o.payout)}` : `${l.cashed} ${fmt(o.payout)} (${o.multiplier}x)`;
    if (o.push || o.status === "push") return `${l.pushMsg} — ${fmt(o.payout)}`;
    return o.won ? `${l.win} ${fmt(o.payout)} (${o.multiplier}x)` : o.payout > 0 ? `${l.back} ${fmt(o.payout)} (${o.multiplier}x)` : l.none;
  };

  const detail = (o: any): string => {
    if (!o) return "";
    if (o.game === "dice") return diceSummary(o, lang);
    if (o.game === "coinflip") return `${l.result}: ${o.result}`;
    if (o.game === "wheel") return `${l.landed} ${o.multiplier}x`;
    if (o.game === "plinko") return `${l.slot} ${Number(o.slot) + 1}: ${o.multiplier}x`;
    if (o.game === "limbo") return `${l.rolled} ${Number(o.roll).toFixed(2)}x · ${Number(o.target).toFixed(2)}x`;
    if (o.game === "rps") return `${o.pick} vs ${o.house}`;
    if (o.game === "hilo") return `${l.cards}: ${Array.isArray(o.cards) ? o.cards.length : 0} · ${l.winsLbl}: ${o.wins ?? 0}`;
    if (o.game === "keno") return `${l.hits}: ${o.matches}/${Array.isArray(o.picks) ? o.picks.length : 0}`;
    if ((o.game === "tower" || o.game === "stairs") && o.end) return `${l.climbed}: ${o.wins}`;
    if (o.game === "multi-hot-5") return `${l.linesHit}: ${Array.isArray(o.lines) ? o.lines.length : 0}${o.multiHot ? " · 5x MULTI HOT" : ""}`;
    return "";
  };

  const off = !API_CONFIGURED || busy;
  const pageTitle = dedicated || game === "multi-hot-5" ? t("multi-hot-5") : t("games");

  return (
    <CustomerShell>
      <div className="top">
        <div>
          <h1 style={{ marginBottom: 2 }}>{pageTitle}</h1>
          <span className="muted">{t("customer")}</span>
        </div>
        <div className="row-wrap">
          <StatusBadge label={bal === null ? "—" : `${fmt(bal)} ${l.coinsLabel}`} tone="emerald" />
          <ThemeSwitch />
          <LangSwitch />
          <button type="button" className="btn small ghost" onClick={logout}>{t("logout")}</button>
        </div>
      </div>

      {!API_CONFIGURED && <StatusNotice tone="coral" message={l.noApi} />}

      {dedicated ? (
        <div className="row-wrap" style={{ marginBottom: 10 }}>
          <Link href="/games" className="btn small ghost">← {l.allGames}</Link>
        </div>
      ) : (
        <div className="scroll">
          {GAMES.map(([g, ic]) => (
            <button type="button" key={g} className={"tab" + (g === game ? " on" : "")} onClick={() => choose(g)}>
              {ic} {gname(g)}
            </button>
          ))}
        </div>
      )}

      <div style={{ marginBottom: 10 }}>
        <button type="button" className="btn small cyan block" onClick={() => setCoinsModalOpen(true)}>
          {t("requestCoins")}
        </button>
      </div>

      <div className="card">
        {game !== "multi-hot-5" && (
          <>
            <p className="muted" style={{ marginTop: 0 }}>{game === "dice" ? "1 · " : ""}{t("bet")}</p>
            <BetChips presets={[10, 50, 100, 500]} value={amount} onSelect={setStake} disabled={!!round} />
            <input
              className="input tabular"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={Number.isFinite(amount) ? amount : ""}
              disabled={!!round}
              onChange={(e) => setStake(Number(e.target.value))}
            />
          </>
        )}

        {game === "multi-hot-5" && (
          <MultiHot5Game
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            runBet={runInstantBet}
            balance={bal}
            onSelectStake={setStake}
            onRequestCoins={() => setCoinsModalOpen(true)}
            setBalance={(b) => setBal(String(b))}
            reloadBalance={loadBalance}
            onSettled={loadHistory}
          />
        )}
        {game === "dice" && <DiceGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "coinflip" && <CoinflipGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "wheel" && <WheelGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "plinko" && <PlinkoGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "crash" && (
          <CrashGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            activeRound={crashInfo}
            lastOut={out}
            onStart={startCrash}
            onCashout={cashCrash}
            onStatusResolved={onCrashStatusResolved}
            onError={showErr}
          />
        )}
        {game === "limbo" && <LimboGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "rps" && <RpsGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "hilo" && (
          <HiLoGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            round={hilo}
            onStart={startHilo}
            onGuess={guessHilo}
            onCashout={cashHilo}
          />
        )}
        {game === "mines" && (
          <MinesGame
            amount={amount}
            mineCount={mineCount}
            setMineCount={setMineCount}
            round={round}
            opened={opened}
            mines={mines}
            minesInfo={minesInfo}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            onStart={startMines}
            onCashout={cashMines}
            onPick={pickTile}
          />
        )}
        {game === "keno" && <KenoGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "tower" && (
          <TowerGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            runBet={runInstantBet}
            runAction={runAction}
            resume={resume}
            onRoundUpdate={(id) => setRound(id)}
            onSettled={loadHistory}
          />
        )}
        {game === "stairs" && (
          <StairsGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            runBet={runInstantBet}
            runAction={runAction}
            resume={resume}
            onRoundUpdate={(id) => setRound(id)}
            onSettled={loadHistory}
          />
        )}
        {game === "scratch" && (
          <ScratchGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            runBet={runInstantBet}
            reloadBalance={loadBalance}
            onSettled={loadHistory}
          />
        )}
      </div>

      {err && (
        <StatusNotice
          tone="coral"
          message={err.msg}
          action={err.noCoins ? (
            <button type="button" className="btn small block" onClick={() => setCoinsModalOpen(true)}>
              {t("requestCoins")}
            </button>
          ) : undefined}
        />
      )}

      {out && game !== "multi-hot-5" && game !== "scratch" && !((out.game === "hilo" || out.game === "tower" || out.game === "stairs") && out.status === "open") && (
        <div className="card">
          <div className="row-wrap" style={{ justifyContent: "space-between" }}>
            <b>{headline(out)}</b>
            {out.status && out.status !== "open" && <Badge s={out.status} />}
          </div>
          {detail(out) && <p className="muted">{detail(out)}</p>}
          {canVerify(out.game) && out.roundId && out.status && out.status !== "open" && <VerifyRound key={out.roundId} roundId={out.roundId} lang={lang} />}
          {(out.proof || out.seedHash) && (
            <details style={{ marginTop: 6 }}>
              <summary className="muted">{l.details}</summary>
              <div style={{ fontSize: 12, marginTop: 6, wordBreak: "break-all" }}>
                <div><b>ID:</b> {out.roundId}</div>
                {out.game === "dice" && diceSummary(out, lang) && <div>{diceSummary(out, lang)}</div>}
                {out.proof?.rtpUsed !== undefined && <div><b>{l.rtp}:</b> {out.proof.rtpUsed}%</div>}
                {(out.proof?.seedHash || out.seedHash) && <div><b>{l.seedHash}:</b> {out.proof?.seedHash ?? out.seedHash}</div>}
                {out.proof?.seed && <div><b>{l.seed}:</b> {out.proof.seed}</div>}
                {out.proof?.hmac && <div><b>{l.hmac}:</b> {out.proof.hmac}</div>}
              </div>
            </details>
          )}
        </div>
      )}

      <div className="top" style={{ marginTop: 18, marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>{t("recentRounds")}</h3>
        <button type="button" className="btn small ghost" onClick={loadHistory}>{t("refresh")}</button>
      </div>
      <div className="card">
        {history.length === 0 && <EmptyState message={l.noHistory} />}
        {history.map((r) => (
          <div key={r.roundId} className="item">
            <div>
              <span className="row-wrap">{gname(r.game)} <Badge s={r.status} /></span>
              <div className="muted tabular" style={{ fontSize: 11 }}>{r.multiplier}x · {new Date(r.createdAt).toLocaleTimeString()}</div>
              {r.game === "dice" && diceSummary(r.outcome, lang) && <div className="muted" style={{ fontSize: 11 }}>{diceSummary(r.outcome, lang)}</div>}
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="tabular">{fmt(r.bet)} → <b className={r.status === "won" ? "ok" : r.status === "push" ? "" : "muted"}>{fmt(r.payout)}</b></div>
              {canVerify(r.game) && r.roundId && <VerifyRound roundId={r.roundId} lang={lang} />}
              {r.proof?.seedHash && (
                <details style={{ fontSize: 11 }}>
                  <summary className="muted">{t("verifyRound")}</summary>
                  <div style={{ maxWidth: 260, wordBreak: "break-all", textAlign: "left" }}>
                    {r.game === "dice" && diceSummary(r.outcome, lang) && <div>{diceSummary(r.outcome, lang)}</div>}
                    <div><b>{l.seedHash}:</b> {r.proof.seedHash}</div>
                    <div><b>{l.seed}:</b> {r.proof.seed}</div>
                    <div><b>{l.hmac}:</b> {r.proof.hmac}</div>
                  </div>
                </details>
              )}
            </div>
          </div>
        ))}
      </div>

      <RequestCoinsModal
        open={coinsModalOpen}
        suggestedAmount={Math.max(100, amount || 100)}
        onClose={() => setCoinsModalOpen(false)}
        onSubmitted={() => { loadBalance(); }}
      />
    </CustomerShell>
  );
}
