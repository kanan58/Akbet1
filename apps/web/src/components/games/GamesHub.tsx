"use client";
import InstallButton from "../InstallButton";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { friendly } from "../../lib/authErrors";
import { diceSummary } from "./diceInfo";
import BetChips from "../BetChips";
import GameGrid from "./GameGrid";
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
const FoxyHot20Game = dynamic(() => import("./FoxyHot20Game"), { ssr: false, loading: GameLoading });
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
const ScratchGame = dynamic(() => import("./ScratchGame"), { ssr: false, loading: GameLoading });
const ThreeCardPokerGame = dynamic(() => import("./ThreeCardPokerGame"), { ssr: false, loading: GameLoading });
const PaiGowPokerGame = dynamic(() => import("./PaiGowPokerGame"), { ssr: false, loading: GameLoading });
const TankGame = dynamic(() => import("./TankGame"), { ssr: false, loading: GameLoading });
const TowersGame = dynamic(() => import("./TowersGame"), { ssr: false, loading: GameLoading });
const RoadCrossGame = dynamic(() => import("./RoadCrossGame"), { ssr: false, loading: GameLoading });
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
  ["keno", "🎱"],
  ["scratch", "🎟️"],
  ["foxy-hot-20", "🦊"],
  ["tank", "🛡️"],
  ["roadcross", "🐔"],
  ["towers", "🏰"],
  ["three_card_poker", "♠️"],
  ["pai_gow_poker", "🎴"],
] as const;

// Names of the two poker games (the older games take their names from the shared dictionary).
const POKER_NAMES: Record<"en" | "am", Record<string, string>> = {
  en: { three_card_poker: "Three Card Poker", pai_gow_poker: "Pai Gow Poker" },
  am: { three_card_poker: "ሶስት ካርድ ፖከር", pai_gow_poker: "ፓይ ጋው ፖከር" },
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
    coinsLabel: "coins", allGames: "All games", cards: "Cards", winsLbl: "Wins", hitsLbl: "Hits", stagesLbl: "Stages cleared", lanesLbl: "Lanes crossed",
  },
  am: {
    noApi: "የAPI አድራሻው ባዶ ነው ወይም localhost ላይ ነው። NEXT_PUBLIC_API_URL አስገብተው እንደገና ያስጀምሩ።",
    noCoins: "ለዚህ ውርርድ በቂ ሳንቲም የለም።", enterBet: "የውርርድ መጠን ያስገቡ።",
    rolled: "የወጣው", result: "ውጤት", landed: "የደረሰው", slot: "ቦታ", linesHit: "የአሸናፊ መስመሮች",
    win: "🎉 አሸንፈዋል", pushMsg: "እኩል ተመላሽ (1.00x)", back: "ተመልሷል", none: "በዚህ ጊዜ አላሸነፉም",
    cashed: "ተቀብለዋል", crashed: "የተከሰከሰው በ", boom: "ፈንጂ ነካችሁ!", safe: "ደህና!", cleared: "ሁሉም ደህና ሳጥኖች ተገኝተዋል!",
    opened: "ተከፍቷል", details: "የዙር ማረጋገጫ እና ዝርዝር", loadBal: "ቀሪ ሂሳብዎን መጫን አልተቻለም",
    noHistory: "እስካሁን የተጠናቀቁ ዙሮች የሉም።", seedHash: "የዘር ሃሽ", seed: "የተገለጠ ዘር", hmac: "HMAC", rtp: "ጥቅም ላይ የዋለ RTP",
    coinsLabel: "ሳንቲም", allGames: "ሁሉም ጨዋታዎች", cards: "ካርዶች", winsLbl: "ድሎች", hitsLbl: "ትክክል", stagesLbl: "የተጠናቀቁ ደረጃዎች", lanesLbl: "የተሻገሩ መስመሮች",
  },
};

export default function GamesHub({ initialGame = "multi-hot-5", dedicated = false }: { initialGame?: string; dedicated?: boolean }) {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const gname = (g: string) => POKER_NAMES[lang][g] ?? t(g);
  const [game, setGame] = useState(initialGame);
  const [amount, setAmount] = useState(10);
  const [mineCount, setMineCount] = useState(3);
  const [round, setRound] = useState("");
  const [opened, setOpened] = useState<number[]>([]);
  const [mines, setMines] = useState<number[]>([]);
  const [minesInfo, setMinesInfo] = useState<{ multiplier: number; next: number } | null>(null);
  const [hilo, setHilo] = useState<any>(null);          // open Hi-Lo round (server view) or null
  const [resume, setResume] = useState<any>(null);      // open poker hand from /games/active
  const [tank, setTank] = useState<any>(null);          // open Tank round (server view) or null
  const [towers, setTowers] = useState<any>(null);        // open Towers round (server view) or null
  const [road, setRoad] = useState<any>(null);          // open Road Cross round (server view) or null
  const [crashInfo, setCrashInfo] = useState<{ roundId: string; startedAt: number; growth: number; offset: number; seedHash?: string } | null>(null);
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
    } else if (r.game === "three_card_poker" || r.game === "pai_gow_poker") {
      setResume(r);
      setCrashInfo(null);
    } else if (r.game === "tank") {
      setTank(r);
      setCrashInfo(null);
    } else if (r.game === "roadcross") {
      setRoad(r);
      setCrashInfo(null);
    } else if (r.game === "towers") {
      setTowers(r);
      setCrashInfo(null);
    } else {
      setCrashInfo({ roundId: r.roundId, startedAt: r.startedAt, growth: r.growth, offset: r.now - Date.now(), seedHash: r.seedHash });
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
      // The slot shows the new balance itself once its reels have stopped (so the result is not spoiled early).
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
    const isSlot = path === "/games/multi-hot-5" || path === "/games/foxy-hot-20";
    const res = await run(() => post(path, { ...body, idempotencyKey: key }), { deferBalance: isSlot });
    if (res) {
      idemKeyRef.current = newKey();      // a lost answer keeps the SAME key, so a retry can never charge twice
      if (/\/deal$/.test(path)) { if (res.roundId) setRound(res.roundId); } // poker: the hand is open now, the bet chips stay locked
      else if (!isSlot) loadHistory();
    }
    return res;
  };

  // One step of an open poker hand (play / fold / set). The game sends its own idempotency key for every step.
  const runAction = (path: string, body: object) => run(() => post(path, body));

  const startCrash = async () => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/crash/start", { amount, idempotencyKey: key }));
    if (r?.roundId) {
      idemKeyRef.current = newKey();
      setCrashInfo({ roundId: r.roundId, startedAt: r.startedAt, growth: r.growth, offset: r.now - Date.now(), seedHash: r.seedHash });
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

  // Tank: the server plays every stage; each action returns the new round view or the final result. One stage keeps ONE
  // idempotency key until the server answers, so a lost reply followed by a retry can never play two stages.
  const tankKey = useRef({ id: "", key: "" });
  const keyFor = (id: string) => {
    if (tankKey.current.id !== id) tankKey.current = { id, key: newKey() };
    return tankKey.current.key;
  };
  const finishTank = (r: any) => {
    if (r.status === "open") { setTank(r); setRound(r.roundId); return; }
    setTank(null);
    setRound("");
    loadHistory();
  };
  const syncTank = () => api("/games/active").then((rounds: any[]) => {
    const r = rounds.find((x) => x.game === "tank");
    if (r) { setTank(r); setRound(r.roundId); } else { setTank(null); setRound(""); }
  }).catch(() => {});
  const startTank = async () => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/tank/start", { amount, idempotencyKey: key }));
    if (r?.roundId) { idemKeyRef.current = newKey(); finishTank(r); } else syncTank();
    return r;
  };
  const advanceTank = async () => {
    const r = await run(() => post("/games/tank/advance", { roundId: round, idempotencyKey: keyFor(`${round}:${tank?.stage ?? 0}`) }));
    if (r?.roundId) finishTank(r); else syncTank();
    return r;
  };
  const cashTank = async () => {
    const r = await run(() => post("/games/tank/cashout", { roundId: round, idempotencyKey: keyFor(`${round}:cash`) }));
    if (r?.roundId) finishTank(r); else syncTank();
    return r;
  };

  // Road Cross: the server decides every lane. One lane keeps ONE idempotency key until the server answers, so a lost reply
  // followed by a retry can never cross two lanes. Starting keeps one key per (stake, risk) until the round exists.
  const roadKey = useRef({ id: "", key: "" });
  const roadKeyFor = (id: string) => {
    if (roadKey.current.id !== id) roadKey.current = { id, key: newKey() };
    return roadKey.current.key;
  };
  const finishRoad = (r: any) => {
    if (r.status === "open") { setRoad(r); setRound(r.roundId); return; }
    setRoad(null);
    setRound("");
    loadHistory();
  };
  const syncRoad = () => api("/games/active").then((rounds: any[]) => {
    const r = rounds.find((x) => x.game === "roadcross");
    if (r) { setRoad(r); setRound(r.roundId); } else { setRoad(null); setRound(""); }
  }).catch(() => {});
  const startRoad = async (risk: string) => {
    if (!validBet()) return;
    const key = roadKeyFor(`start:${amount}:${risk}`);
    const r = await run(() => post("/games/roadcross/start", { amount, risk, idempotencyKey: key }));
    if (r?.roundId) { roadKey.current = { id: "", key: "" }; finishRoad(r); } else syncRoad();
    return r;
  };
  const advanceRoad = async () => {
    const r = await run(() => post("/games/roadcross/advance", { roundId: round, idempotencyKey: roadKeyFor(`${round}:${road?.lane ?? 0}`) }));
    if (r?.roundId) finishRoad(r); else syncRoad();
    return r;
  };
  const cashRoad = async () => {
    const r = await run(() => post("/games/roadcross/cashout", { roundId: round, idempotencyKey: roadKeyFor(`${round}:cash`) }));
    if (r?.roundId) finishRoad(r); else syncRoad();
    return r;
  };

  // Towers: the server picks the row and answers every tap. One (round, row, tile) keeps ONE idempotency key until answered.
  const finishTowers = (r: any) => {
    if (r.status === "open") { setTowers(r); setRound(r.roundId); return; }
    setTowers(null);
    setRound("");
    loadHistory();
  };
  const syncTowers = () => api("/games/active").then((rounds: any[]) => {
    const r = rounds.find((x) => x.game === "towers");
    if (r) { setTowers(r); setRound(r.roundId); } else { setTowers(null); setRound(""); }
  }).catch(() => {});
  const startTowers = async (level: string) => {
    if (!validBet()) return;
    const key = idemKeyRef.current;
    const r = await run(() => post("/games/towers/start", { amount, level, idempotencyKey: key }));
    if (r?.roundId) { idemKeyRef.current = newKey(); finishTowers(r); } else syncTowers();
    return r;
  };
  const pickTowers = async (tile: number) => {
    const r = await run(() => post("/games/towers/pick", { roundId: round, tile, idempotencyKey: keyFor(`${round}:${towers?.stage ?? 0}:${tile}`) }));
    if (r?.roundId) finishTowers(r); else syncTowers();
    return r;
  };
  const cashTowers = async () => {
    const r = await run(() => post("/games/towers/cashout", { roundId: round, idempotencyKey: keyFor(`${round}:tcash`) }));
    if (r?.roundId) finishTowers(r); else syncTowers();
    return r;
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
    setTank(null);
    setRoad(null);
    setTowers(null);
    setCrashInfo(null);
    idemKeyRef.current = newKey();
    setResume(null);
    if (API_CONFIGURED && (g === "crash" || g === "mines" || g === "hilo" || g === "tank" || g === "roadcross" || g === "towers" || g === "three_card_poker" || g === "pai_gow_poker")) {
      api("/games/active").then((rounds: any[]) => {
        const r = rounds.find((x) => x.game === g);
        if (r && gameRef.current === g) applyRound(r);
      }).catch(showErr);
    }
  };

  if (!me) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  const headline = (o: any): string => {
    if (!o) return "";
    if (o.game === "hilo" && o.status === "open") return `🃏 ${o.wins} · ${o.multiplier}x`;
    if (o.game === "towers" && o.status === "open") return `🏰 ${o.stage}/${o.rows} · ${o.multiplier}x`;
    if (o.game === "towers") return `🏰 ${o.cleared ?? 0}/8`;
    if (o.game === "tank" && o.status === "open") return `🛡️ ${o.stage}/${o.stages} · ${o.multiplier}x`;
    if (o.game === "roadcross" && o.status === "open") return `🐔 ${o.lane}/${o.lanes} · ${o.multiplier}x`;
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
    if (o.game === "keno") return `${l.hitsLbl}: ${o.hitCount ?? 0}/${Array.isArray(o.picks) ? o.picks.length : 0}`;
    if (o.game === "scratch") return o.win ? `3 × ${o.multiplier}x` : "";
    if (o.game === "tank") return `${l.stagesLbl}: ${o.stages ?? 0}/15`;
    if (o.game === "roadcross") return `${l.lanesLbl}: ${o.cleared ?? 0}/20`;
    if (o.game === "hilo") return `${l.cards}: ${Array.isArray(o.cards) ? o.cards.length : 0} · ${l.winsLbl}: ${o.wins ?? 0}`;
    if (o.game === "multi-hot-5") return `${l.linesHit}: ${Array.isArray(o.lines) ? o.lines.length : 0}${o.multiHot ? ` · ${Number(o.hotMultiplier) || 5}x MULTI HOT` : ""}`;
    if (o.game === "foxy-hot-20") return `${l.linesHit}: ${Array.isArray(o.lines) ? o.lines.length : 0}${o.wildWin ? " · WILD" : ""}`;
    return "";
  };

  const off = !API_CONFIGURED || busy;
  const pageTitle = game === "foxy-hot-20" ? t("foxy-hot-20") : dedicated || game === "multi-hot-5" ? t("multi-hot-5") : t("games");

  return (
    <CustomerShell>
      <div className="top">
        <div>
          <h1 style={{ marginBottom: 2 }}>{pageTitle}</h1>
          <span className="muted">{t("customer")}</span>
        </div>
        <div className="row-wrap">
          <StatusBadge label={bal === null ? "—" : `${fmt(bal)} ${l.coinsLabel}`} tone="emerald" />
          <InstallButton /><ThemeSwitch />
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
        <GameGrid layout="strip" ids={GAMES.map(([id]) => id)} lang={lang} nameOf={gname} onSelect={choose} activeId={game} />
      )}

      <div style={{ marginBottom: 10 }}>
        <button type="button" className="btn small cyan block" onClick={() => setCoinsModalOpen(true)}>
          {t("requestCoins")}
        </button>
      </div>

      <div className="card">
        {game !== "multi-hot-5" && game !== "foxy-hot-20" && game !== "crash" && game !== "roadcross" && (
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
        {game === "foxy-hot-20" && (
          <FoxyHot20Game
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
        {game === "plinko" && <PlinkoGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} balance={bal} onSelectStake={setStake} />}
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
            balance={bal}
            onSelectStake={setStake}
          />
        )}
        {game === "limbo" && <LimboGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} balance={bal} onSelectStake={setStake} />}
        {game === "rps" && <RpsGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} balance={bal} onSelectStake={setStake} history={history} />}
        {game === "keno" && <KenoGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} />}
        {game === "scratch" && <ScratchGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet} balance={bal} onSelectStake={setStake} />}
        {game === "three_card_poker" && (
          <ThreeCardPokerGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet}
            runAction={runAction} resume={resume} onRoundUpdate={(id) => setRound(id)} onSettled={loadHistory} />
        )}
        {game === "pai_gow_poker" && (
          <PaiGowPokerGame amount={amount} busy={busy} disabled={off} lang={lang} lastOut={out} runBet={runInstantBet}
            runAction={runAction} resume={resume} onRoundUpdate={(id) => setRound(id)} onSettled={loadHistory} />
        )}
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
            balance={bal}
            onSelectStake={setStake}
          />
        )}
        {game === "tank" && (
          <TankGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            round={tank}
            onStart={startTank}
            onAdvance={advanceTank}
            onCashout={cashTank}
          />
        )}
        {game === "towers" && (
          <TowersGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            round={towers}
            onStart={startTowers}
            onPick={pickTowers}
            onCashout={cashTowers}
          />
        )}
        {game === "roadcross" && (
          <RoadCrossGame
            amount={amount}
            busy={busy}
            disabled={off}
            lang={lang}
            lastOut={out}
            round={road}
            onStart={startRoad}
            onAdvance={advanceRoad}
            onCashout={cashRoad}
            balance={bal}
            onSelectStake={setStake}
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
            balance={bal}
            onSelectStake={setStake}
            history={history}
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

      {out && game !== "multi-hot-5" && game !== "foxy-hot-20" && game !== "keno" && game !== "three_card_poker" && game !== "pai_gow_poker" && !(out.game === "hilo" && out.status === "open") && !(out.game === "tank" && out.status === "open") && !(out.game === "roadcross" && out.status === "open") && !(out.game === "towers" && out.status === "open") && (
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
