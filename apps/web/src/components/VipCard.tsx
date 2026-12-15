"use client";
import { useState } from "react";
// @ts-ignore  this project has no @types/react-dom; createPortal is used only to mount the ladder sheet on <body>
import { createPortal } from "react-dom";
import Link from "next/link";
import { useLang } from "../ui";

// VIP loyalty UI. Data comes from the server (GET /me/profile -> vip, or GET /me/vip-levels); nothing is computed
// here except bar widths. Inline CSS + one inline SVG only: no images, no fonts, no animation (2G/EDGE friendly).

export type VipTier = {
  level: number; rankName: string; minEtb: number; maxEtb: number | null; bonusEtb: number;
  status: "claimed" | "current" | "locked"; credited: boolean; isCurrentLevel: boolean;
};
export type VipData = {
  level: number; maxLevel: number; rankName: string;
  cumulativeDepositEtb: number; cumulativeTurnoverEtb: number;
  nextLevel: number | null; nextRankName: string | null; nextLevelTargetEtb: number | null;
  remainingDepositEtb: number; remainingTurnoverEtb: number; nextLevelBonusEtb: number;
  nearNextLevel: boolean; wageringMultiplier: number; promoEnabled: boolean; pendingBonusEtb: number;
  tiers: VipTier[];
};

const T = {
  en: {
    title: "VIP level", level: "Level", next: "Next", bonus: "Bonus", left: "left", ladder: "All 30 levels", close: "Close",
    claimed: "Claimed", current: "In progress", locked: "Locked", maxed: "Top level reached", almost: "Almost there!",
    almostSub: "Only {n} ETB to level {l}.", addDeposit: "Deposit", deposit: "Deposit", turnover: "Turnover",
    rule: "Both deposit and turnover must reach the level target. Each level bonus is paid once and must be wagered {x}x before withdrawal.",
    paused: "VIP bonuses are paused right now.", pending: "Bonus waiting to be credited:", etb: "ETB", pay: "Paid", unpaid: "Pending",
    walletHint: "Deposit {n} ETB more to reach level {l} (+{b} ETB bonus).", range: "Deposits",
  },
  am: {
    title: "የVIP ደረጃ", level: "ደረጃ", next: "ቀጣይ", bonus: "ጉርሻ", left: "ቀርቷል", ladder: "ሁሉም 30 ደረጃዎች", close: "ዝጋ",
    claimed: "የተወሰደ", current: "በሂደት ላይ", locked: "ተቆልፏል", maxed: "ከፍተኛ ደረጃ ደርሰዋል", almost: "ተቃርበዋል!",
    almostSub: "ለደረጃ {l} {n} ብር ብቻ ይቀራል።", addDeposit: "ገንዘብ ያስገቡ", deposit: "ተቀማጭ", turnover: "ውርርድ",
    rule: "ተቀማጭ እና ውርርድ ሁለቱም የደረጃው ግብ ላይ መድረስ አለባቸው። እያንዳንዱ ጉርሻ አንድ ጊዜ ብቻ ይሰጣል፤ ከማውጣት በፊት {x} እጥፍ መጫወት ያስፈልጋል።",
    paused: "የVIP ጉርሻዎች ለጊዜው ቆመዋል።", pending: "ገቢ የሚደረግ ጉርሻ:", etb: "ብር", pay: "ተከፍሏል", unpaid: "በመጠባበቅ ላይ",
    walletHint: "ለደረጃ {l} ተጨማሪ {n} ብር ያስገቡ (+{b} ብር ጉርሻ)።", range: "ተቀማጭ",
  },
} as const;
const RANK_AM: Record<string, string> = { Starter: "ጀማሪ", Bronze: "ነሐስ", Silver: "ብር", Gold: "ወርቅ", Platinum: "ፕላቲነም", Diamond: "አልማዝ", Legend: "ሌጀንድ" };
const COLOR: Record<string, string> = { Starter: "#94a3b8", Bronze: "#cd7f32", Silver: "#c0c8d4", Gold: "#f5c542", Platinum: "#7fd6e6", Diamond: "#7aa7ff", Legend: "#c084fc" };

const etb = (n: number) => Math.round(n).toLocaleString("en-US");
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
const clamp = (n: number) => Math.max(0, Math.min(100, n));

function Badge({ rank, size = 40 }: { rank: string; size?: number }) {
  const c = COLOR[rank] ?? COLOR.Starter;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={rank} style={{ flex: "none" }}>
      <path d="M20 3 33 8v10c0 9-5.5 15.5-13 19C12.5 33.5 7 27 7 18V8z" fill={c} fillOpacity=".22" stroke={c} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="m20 11 2.8 5.8 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L11 17.7l6.2-.9z" fill={c} />
    </svg>
  );
}

function Bar({ label, value, target, base, color }: { label: string; value: number; target: number; base: number; color: string }) {
  const pct = clamp(((value - base) / Math.max(1, target - base)) * 100);
  return (
    <div className="vip-bar">
      <div className="vip-barh"><span>{label}</span><b>{etb(value)} / {etb(target)}</b></div>
      <div className="vip-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <i style={{ width: pct + "%", background: color }} />
      </div>
    </div>
  );
}

export function VipCard({ vip }: { vip: VipData }) {
  const { lang } = useLang();
  const s = T[lang];
  const [open, setOpen] = useState(false);
  const rank = lang === "am" ? RANK_AM[vip.rankName] ?? vip.rankName : vip.rankName;
  const color = COLOR[vip.rankName] ?? COLOR.Starter;
  const cur = vip.tiers.find((t) => t.isCurrentLevel);
  const base = cur ? cur.minEtb : 0;
  const target = vip.nextLevelTargetEtb;
  const showNear = vip.nearNextLevel && vip.nextLevel != null && vip.cumulativeDepositEtb > 0;
  const nearLeft = Math.max(vip.remainingDepositEtb, vip.remainingTurnoverEtb);

  return (
    <section className="vip-card" aria-label={s.title}>
      <style>{CSS}</style>
      <div className="vip-top">
        <Badge rank={vip.rankName} />
        <div className="vip-id">
          <b style={{ color }}>{rank}</b>
          <span>{s.level} {vip.level} / {vip.maxLevel}</span>
        </div>
        <button type="button" className="vip-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>{s.ladder} ›</button>
      </div>

      {showNear && (
        <p className="vip-near" role="status">
          <b>{s.almost}</b> {fill(s.almostSub, { n: etb(nearLeft), l: vip.nextLevel ?? "" })}
          {vip.remainingDepositEtb > 0 && <> <Link href="/wallet?tab=deposit" className="vip-cta">{s.addDeposit}</Link></>}
        </p>
      )}

      {target != null && vip.nextLevel != null ? (
        <>
          <Bar label={s.deposit} value={vip.cumulativeDepositEtb} target={target} base={base} color={color} />
          <Bar label={s.turnover} value={vip.cumulativeTurnoverEtb} target={target} base={base} color="#38bdf8" />
          <p className="vip-next">
            {s.next}: {s.level} {vip.nextLevel} · {s.bonus} <b>+{etb(vip.nextLevelBonusEtb)} {s.etb}</b>
            <span> · {etb(vip.remainingDepositEtb)} {s.etb} {s.deposit.toLowerCase()} / {etb(vip.remainingTurnoverEtb)} {s.etb} {s.turnover.toLowerCase()} {s.left}</span>
          </p>
        </>
      ) : (
        <p className="vip-next"><b>{s.maxed}</b></p>
      )}

      {!vip.promoEnabled && <p className="vip-note">{s.paused}</p>}
      {vip.pendingBonusEtb > 0 && <p className="vip-note">{s.pending} {etb(vip.pendingBonusEtb)} {s.etb}</p>}
      <p className="vip-rule">{fill(s.rule, { x: vip.wageringMultiplier })}</p>

      {open && typeof document !== "undefined" ? createPortal(<VipLadderSheet vip={vip} onClose={() => setOpen(false)} />, document.body) : null}
    </section>
  );
}

export function VipLadderSheet({ vip, onClose }: { vip: VipData; onClose: () => void }) {
  const { lang } = useLang();
  const s = T[lang];
  const label = (t: VipTier) => (t.status === "claimed" ? s.claimed : t.status === "current" ? s.current : s.locked);
  return (
    <div className="vip-ov" onClick={onClose}>
      <style>{CSS}</style>
      <div className="vip-sheet" role="dialog" aria-modal="true" aria-label={s.ladder} onClick={(e) => e.stopPropagation()}>
        <div className="vip-sh">
          <b>{s.ladder}</b>
          <button type="button" className="vip-x" onClick={onClose} aria-label={s.close}>✕</button>
        </div>
        <ol className="vip-list">
          {vip.tiers.map((t) => {
            const c = COLOR[t.rankName] ?? COLOR.Starter;
            const rk = lang === "am" ? RANK_AM[t.rankName] ?? t.rankName : t.rankName;
            return (
              <li key={t.level} className={"vip-it " + t.status + (t.isCurrentLevel ? " me" : "")}>
                <span className="vip-n" style={{ borderColor: c, color: c }}>{t.level}</span>
                <span className="vip-m">
                  <b>{rk}</b>
                  <small>{s.range}: {etb(t.minEtb)}{t.maxEtb != null ? `–${etb(t.maxEtb)}` : "+"} {s.etb}</small>
                </span>
                <span className="vip-r">
                  <b>{t.bonusEtb > 0 ? `+${etb(t.bonusEtb)}` : "0"} {s.etb}</b>
                  <small className={"vip-st " + t.status}>
                    {label(t)}{t.status === "claimed" && t.level > 0 ? ` · ${t.credited ? s.pay : s.unpaid}` : ""}
                  </small>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="vip-rule">{fill(s.rule, { x: vip.wageringMultiplier })}</p>
      </div>
    </div>
  );
}

// Small strip for the wallet deposit screen: how much more to deposit for the next level.
export function VipWalletHint({ vip }: { vip: VipData | null }) {
  const { lang } = useLang();
  const s = T[lang];
  if (!vip || vip.nextLevel == null || vip.remainingDepositEtb <= 0) return null;
  return (
    <p className="vip-hint" role="note">
      <style>{CSS}</style>
      <Badge rank={vip.rankName} size={20} />
      <span>{fill(s.walletHint, { n: etb(vip.remainingDepositEtb), l: vip.nextLevel, b: etb(vip.nextLevelBonusEtb) })}</span>
    </p>
  );
}

const CSS = `
.vip-card{background:var(--card,#11192e);border:1px solid var(--line,#243356);border-radius:14px;padding:12px;margin:10px 0;display:flex;flex-direction:column;gap:8px;min-width:0}
.vip-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.vip-id{display:flex;flex-direction:column;flex:1 1 90px;min-width:0}
.vip-id b{font-size:16px}.vip-id span{font-size:12px;color:var(--muted,#8fa0c4)}
.vip-link{background:none;border:1px solid var(--line,#243356);color:var(--accent-cyan,#38bdf8);border-radius:8px;padding:8px 10px;min-height:40px;font-size:12px;cursor:pointer}
.vip-bar{display:flex;flex-direction:column;gap:3px}
.vip-barh{display:flex;justify-content:space-between;gap:6px;font-size:12px;color:var(--muted,#8fa0c4)}
.vip-barh b{color:var(--text,#e6ecff);font-weight:600;overflow-wrap:anywhere;text-align:right}
.vip-track{height:8px;border-radius:4px;background:var(--bg-canvas,#0b1222);border:1px solid var(--line,#243356);overflow:hidden}
.vip-track i{display:block;height:100%;border-radius:3px}
.vip-next{margin:0;font-size:13px;color:var(--text,#e6ecff);overflow-wrap:anywhere}.vip-next span{color:var(--muted,#8fa0c4);font-size:12px}
.vip-near{margin:0;padding:8px 10px;border-radius:10px;background:rgba(245,197,66,.14);border:1px solid #f5c542;color:var(--text,#e6ecff);font-size:13px}
.vip-cta{color:var(--accent-cyan,#38bdf8);font-weight:700;margin-left:4px;text-decoration:underline}
.vip-note{margin:0;font-size:12px;color:#f5c542}
.vip-rule{margin:0;font-size:11px;color:var(--muted,#8fa0c4);line-height:1.4}
.vip-hint{display:flex;align-items:center;gap:8px;margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--card,#11192e);border:1px solid var(--line,#243356);font-size:12px;color:var(--text,#e6ecff)}
.vip-ov{position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center}
.vip-sheet{width:100%;max-width:520px;max-height:88vh;display:flex;flex-direction:column;background:var(--bg-canvas,#0b1222);border:1px solid var(--line,#243356);border-radius:16px 16px 0 0;padding:12px;gap:8px;color:var(--text,#e6ecff)}
.vip-sh{display:flex;align-items:center;justify-content:space-between}
.vip-x{background:none;border:0;color:var(--text,#e6ecff);font-size:18px;min-width:40px;min-height:40px;cursor:pointer}
.vip-list{list-style:none;margin:0;padding:0;overflow-y:auto;display:flex;flex-direction:column;gap:6px;flex:1 1 auto}
.vip-it{display:flex;align-items:center;gap:8px;padding:8px;border-radius:10px;border:1px solid var(--line,#243356);background:var(--card,#11192e)}
.vip-it.locked{opacity:.6}.vip-it.current{border-color:#38bdf8}.vip-it.me{box-shadow:inset 3px 0 0 #38bdf8}
.vip-n{width:28px;height:28px;border:2px solid;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex:none}
.vip-m,.vip-r{display:flex;flex-direction:column;min-width:0}.vip-m{flex:1 1 auto}.vip-r{text-align:right;flex:none}
.vip-m small,.vip-r small{font-size:11px;color:var(--muted,#8fa0c4)}.vip-m b,.vip-r b{font-size:13px}
.vip-st.claimed{color:#4ade80}.vip-st.current{color:#38bdf8}
@media (max-width:340px){.vip-link{width:100%}.vip-it{padding:6px;gap:6px}}
`;
