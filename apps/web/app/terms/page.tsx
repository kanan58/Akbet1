import Link from "next/link";

export default function Terms() {
  return (
    <main className="wrap">
      <div className="top">
        <h1 style={{ marginBottom: 0 }}>Terms and privacy</h1>
        <Link href="/home" className="btn small ghost">Home</Link>
      </div>
      <div className="card">
        <p><b>Replace this page with text approved by your lawyer before launch.</b></p>
        <p className="muted">It must cover at least: who may play (18+), how deposits and withdrawals work through agents, how bets are settled, void bets, how accounts can be frozen, complaint handling, how you store and protect personal data (email address, payment slips), and how players can ask for their data to be deleted. Check Ethiopian data protection and gambling rules with your lawyer.</p>
      </div>
    </main>
  );
}
