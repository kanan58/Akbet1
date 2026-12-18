"use client";
import { useState } from "react";
import { api } from "../../lib/firebase";
import "./zx.css";

type Lang = "en" | "am";

// Games whose finished rounds can be checked with GET /games/verify/:roundId.
export const canVerify = (game: unknown): boolean => game === "mines" || game === "limbo" || game === "hilo" || game === "rps" || game === "keno" || game === "scratch" || game === "tank" || game === "roadcross" || game === "balloon" || game === "three_card_poker" || game === "pai_gow_poker";

const TEXT = {
  en: {
    check: "Verify fairness",
    checking: "Checking...",
    ok: "Verified: the seed, proof and outcome all match.",
    proofOnly: "Proof is valid. This older round cannot be recomputed from its seed.",
    bad: "Could not be verified. Contact support with this round ID.",
    fail: "Verification is not available right now. Try again.",
  },
  am: {
    check: "ፍትሃዊነት አረጋግጥ",
    checking: "በመፈተሽ ላይ...",
    ok: "ተረጋግጧል፦ ዘሩ፣ ማረጋገጫው እና ውጤቱ ይገጣጠማሉ።",
    proofOnly: "ማረጋገጫው ትክክል ነው። ይህ የቆየ ዙር ከዘሩ እንደገና ሊሰላ አይችልም።",
    bad: "ማረጋገጥ አልተቻለም። ይህን የዙር መታወቂያ ይዘው ድጋፍን ያነጋግሩ።",
    fail: "ማረጋገጫ አሁን አይገኝም። እንደገና ይሞክሩ።",
  },
};

type State = "idle" | "loading" | "ok" | "proofOnly" | "bad" | "fail";

/**
 * "Verify fairness" button for a finished round. It calls GET /games/verify/:roundId only when tapped, so nothing extra
 * is downloaded on a slow connection. `outcomeRecomputed === null` means an older Mines round that has a valid proof
 * but cannot be recomputed from its seed.
 */
export default function VerifyRound({ roundId, lang }: { roundId: string; lang: Lang }) {
  const s = TEXT[lang];
  const [state, setState] = useState<State>("idle");

  const run = async () => {
    if (state === "loading") return;
    setState("loading");
    try {
      const r: any = await api(`/games/verify/${encodeURIComponent(roundId)}`);
      if (!r?.verified) setState("bad");
      else setState(r.outcomeRecomputed === null ? "proofOnly" : "ok");
    } catch {
      setState("fail");
    }
  };

  return (
    <div className="vr">
      {(state === "idle" || state === "loading" || state === "fail") && (
        <button type="button" className="btn small ghost" disabled={state === "loading"} onClick={run}>
          {state === "loading" ? s.checking : s.check}
        </button>
      )}
      {state === "ok" && <span className="ok">✔ {s.ok}</span>}
      {state === "proofOnly" && <span className="ok">✔ {s.proofOnly}</span>}
      {state === "bad" && <span className="bad">✖ {s.bad}</span>}
      {state === "fail" && <div className="bad" style={{ marginTop: 4 }}>{s.fail}</div>}
    </div>
  );
}
