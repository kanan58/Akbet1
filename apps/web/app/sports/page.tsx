"use client";
import InstallButton from "../../src/components/InstallButton";
import { useEffect, useRef, useState } from "react";
import { api } from "../../src/lib/firebase";
import { friendly } from "../../src/lib/authErrors";
import {
  AmountPresets,
  Badge,
  CustomerShell,
  EmptyState,
  LangSwitch,
  LoadingState,
  StatusNotice,
  ThemeSwitch,
  fmt,
  newKey,
  post,
  useGuard,
  useLang,
} from "../../src/ui";

type Leg = { eventId: string; market: string; line: number; selection: string; odds: number; label: string };

const when = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });

const L = {
  en: {
    noneEvents: "No matches available right now.",
    noneBets: "No bets yet.",
    less: "Less",
    more: "More markets",
    dc: "Double chance",
    totals: "Total goals",
    over: "Over",
    under: "Under",
    single: "Single",
    acc: "Accumulator",
    slipTitle: "Bet slip",
    oddsChanged: "Odds changed for",
    acceptOdds: "Accept new odds and bet",
    odds: "Odds",
    possible: "Possible win",
    stake: "Stake",
    paid: "Paid",
    placed: "Bet placed. Possible win",
  },
  am: {
    noneEvents: "በአሁኑ ጊዜ ምንም ግጥሚያዎች የሉም።",
    noneBets: "እስካሁን ውርርድ የለም።",
    less: "አሳንስ",
    more: "ተጨማሪ ገበያዎች",
    dc: "ድርብ እድል",
    totals: "ጠቅላላ ጎሎች",
    over: "ከላይ",
    under: "ከታች",
    single: "ነጠላ",
    acc: "ጥምር",
    slipTitle: "የውርርድ ወረቀት",
    oddsChanged: "ዕድሎች ተቀይረዋል፦",
    acceptOdds: "አዲሱን ዕድል ተቀብለህ አስገባ",
    odds: "ዕድል",
    possible: "ሊገኝ የሚችል",
    stake: "ውርርድ",
    paid: "የተከፈለ",
    placed: "ውርርዱ ገብቷል። ሊገኝ የሚችል",
  },
};

export default function Sports() {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const [tab, setTab] = useState<"events" | "mybets">("events");
  const [leagues, setLeagues] = useState<any[]>([]);
  const [league, setLeague] = useState("");
  const [events, setEvents] = useState<any[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [slip, setSlip] = useState<Leg[]>([]);
  const [stake, setStake] = useState(50);
  const [bal, setBal] = useState("");
  const [bets, setBets] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [changed, setChanged] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const idemKeyRef = useRef<string>(newKey());

  const loadEvents = (lg: string) => api("/sports/events" + (lg ? "?league=" + lg : "")).then(setEvents).catch(() => {});
  const loadBets = () => api("/sports/bets").then(setBets).catch(() => {});

  useEffect(() => {
    if (!me) return;
    api("/sports/leagues").then(setLeagues).catch(() => {});
    api("/wallet").then((w) => setBal(w.balance)).catch(() => {});
  }, [me]);
  useEffect(() => { if (me) loadEvents(league); }, [me, league]);
  useEffect(() => { if (me && tab === "mybets") loadBets(); }, [me, tab]);

  const isOn = (e: any, market: string, line: number, sel: string) =>
    slip.some((x) => x.eventId === e.id && x.market === market && x.line === line && x.selection === sel);

  const toggle = (e: any, market: string, line: number, sel: string, odds: number, label: string) => {
    setMsg(null);
    setChanged(null);
    idemKeyRef.current = newKey();
    setSlip((s) => {
      const same = s.find((x) => x.eventId === e.id && x.market === market && x.line === line && x.selection === sel);
      const rest = s.filter((x) => x.eventId !== e.id);
      return same ? rest : [...rest, { eventId: e.id, market, line, selection: sel, odds, label: `${e.home} vs ${e.away}: ${label}` }];
    });
  };

  const total = slip.reduce((p, x) => p * x.odds, 1);
  const win = Math.floor(stake * total * 100) / 100;

  const place = async (accept = false, legs = slip) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await post("/sports/bets", {
        stake,
        acceptOddsChange: accept,
        idempotencyKey: idemKeyRef.current,
        legs: legs.map(({ label, ...rest }) => rest),
      });
      if (r.placed) {
        idemKeyRef.current = newKey();
        setSlip([]);
        setChanged(null);
        setBal(String(r.balance));
        setMsg({ ok: true, t: `${l.placed} ${fmt(r.potentialPayout)}` });
        loadBets();
      } else {
        setChanged(r.changed);
      }
    } catch (e: any) {
      setMsg({ ok: false, t: friendly(e, lang) });
    }
    setBusy(false);
  };

  const acceptNew = () => {
    const upd = slip.map((x) => {
      const c = changed!.find((y) => y.eventId === x.eventId);
      return c ? { ...x, odds: c.now } : x;
    });
    setSlip(upd);
    idemKeyRef.current = newKey();
    place(true, upd);
  };

  if (!me) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  const Odd = ({ e, market, line = 0, sel, label, price }: any) =>
    price ? (
      <button type="button" className={"odd" + (isOn(e, market, line, sel) ? " on" : "")} onClick={() => toggle(e, market, line, sel, price, label)}>
        <span>{label.length > 9 ? label.slice(0, 9) : label}</span><b className="tabular">{price.toFixed(2)}</b>
      </button>
    ) : <div />;

  return (
    <CustomerShell>
      <div className="top">
        <h1 style={{ color: "var(--accent-cyan)", marginBottom: 0 }}>{t("sports")}</h1>
        <div className="row-wrap">
          <span className="tabular">{t("balance")}: <b style={{ color: "var(--accent-emerald)" }}>{fmt(bal)}</b></span>
          <InstallButton /><ThemeSwitch />
          <LangSwitch />
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={"tab" + (tab === "events" ? " on" : "")} onClick={() => setTab("events")}>{t("matches")}</button>
        <button type="button" className={"tab" + (tab === "mybets" ? " on" : "")} onClick={() => setTab("mybets")}>{t("myBets")}</button>
        <button type="button" className="tab" onClick={() => (tab === "events" ? loadEvents(league) : loadBets())}>{t("refresh")}</button>
      </div>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.t} />}

      {tab === "events" && (
        <>
          <div className="scroll">
            <button type="button" className={"tab" + (league === "" ? " on" : "")} onClick={() => setLeague("")}>{t("all")}</button>
            {leagues.map((lg) => (
              <button type="button" key={lg.sport_key} className={"tab" + (league === lg.sport_key ? " on" : "")} onClick={() => setLeague(lg.sport_key)}>
                {lg.league} ({lg.events})
              </button>
            ))}
          </div>
          {events.length === 0 && <EmptyState message={l.noneEvents} />}
          {events.map((e) => {
            const m = e.markets;
            return (
              <div key={e.id} className="card">
                <div className="muted">{e.league} · {when(e.start)}</div>
                <div style={{ margin: "6px 0 10px" }}><b>{e.home}</b> vs <b>{e.away}</b></div>
                <div className="grid3">
                  <Odd e={e} market="h2h" sel="home" label="1" price={m.h2h.home} />
                  <Odd e={e} market="h2h" sel="draw" label="X" price={m.h2h.draw} />
                  <Odd e={e} market="h2h" sel="away" label="2" price={m.h2h.away} />
                </div>
                <button type="button" className="btn small ghost" style={{ marginTop: 8 }} onClick={() => setOpen(open === e.id ? null : e.id)}>
                  {open === e.id ? l.less : l.more}
                </button>
                {open === e.id && (
                  <div style={{ marginTop: 10 }}>
                    <p className="muted">{l.dc}</p>
                    <div className="grid3">
                      <Odd e={e} market="dc" sel="1x" label="1X" price={m.dc["1x"]} />
                      <Odd e={e} market="dc" sel="12" label="12" price={m.dc["12"]} />
                      <Odd e={e} market="dc" sel="x2" label="X2" price={m.dc["x2"]} />
                    </div>
                    {Object.keys(m.totals).map((ln) => (
                      <div key={ln}>
                        <p className="muted">{l.totals} {ln}</p>
                        <div className="grid2">
                          <Odd e={e} market="totals" line={Number(ln)} sel="over" label={`${l.over} ${ln}`} price={m.totals[ln].over} />
                          <Odd e={e} market="totals" line={Number(ln)} sel="under" label={`${l.under} ${ln}`} price={m.totals[ln].under} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}

      {tab === "mybets" && (
        <>
          {bets.length === 0 && <EmptyState message={l.noneBets} />}
          {bets.map((b) => (
            <div key={b.id} className="card">
              <div className="item" style={{ border: 0, padding: 0 }}>
                <span className="row-wrap">{b.legs.length > 1 ? `${l.acc} (${b.legs.length})` : l.single} <Badge s={b.status} /></span>
                <b className="tabular">{b.total_odds}x</b>
              </div>
              {b.legs.map((lg: any, i: number) => (
                <div key={i} className="leg muted" style={{ fontSize: 13, padding: "3px 0" }}>
                  {lg.label} @ {lg.odds} <Badge s={lg.status} />
                </div>
              ))}
              <div className="item" style={{ border: 0, paddingBottom: 0 }}>
                <span className="tabular">{l.stake} {fmt(b.stake)}</span>
                <b className="tabular">{b.status === "open" ? `${l.possible}: ${fmt(b.potential_payout)}` : `${l.paid}: ${fmt(b.payout)}`}</b>
              </div>
            </div>
          ))}
        </>
      )}

      {slip.length > 0 && tab === "events" && (
        <div className="slip">
          <b>{l.slipTitle} ({slip.length})</b>
          {slip.map((lg) => (
            <div key={lg.eventId} className="leg">
              <span>{lg.label}</span>
              <span className="row-wrap">
                <b className="tabular">{lg.odds.toFixed(2)}</b>
                <button type="button" className="btn small ghost" onClick={() => setSlip(slip.filter((x) => x.eventId !== lg.eventId))}>×</button>
              </span>
            </div>
          ))}
          {changed ? (
            <>
              <p className="err" style={{ margin: "6px 0" }}>{l.oddsChanged} ({changed.length}).</p>
              <button type="button" className="btn block" disabled={busy} onClick={acceptNew}>{l.acceptOdds}</button>
            </>
          ) : (
            <>
              <div style={{ marginTop: 8 }}>
                <AmountPresets
                  presets={[50, 100, 250, 500]}
                  value={stake}
                  onSelect={(v) => { setStake(v); idemKeyRef.current = newKey(); }}
                  disabled={busy}
                />
              </div>
              <div className="grid2" style={{ margin: "8px 0" }}>
                <input
                  className="input tabular"
                  style={{ margin: 0 }}
                  type="number"
                  inputMode="decimal"
                  value={Number.isFinite(stake) ? stake : ""}
                  onChange={(e) => { setStake(Number(e.target.value)); idemKeyRef.current = newKey(); }}
                />
                <div className="tabular" style={{ alignSelf: "center" }}>
                  {l.odds} {total.toFixed(2)}<br />
                  <b style={{ color: "var(--accent-emerald)" }}>{l.possible}: {fmt(win)}</b>
                </div>
              </div>
              <button type="button" className="btn emerald block" disabled={busy} onClick={() => place()}>{t("placeBet")}</button>
            </>
          )}
        </div>
      )}
    </CustomerShell>
  );
}
