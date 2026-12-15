import type { ReactNode } from "react";
import "./globals.css";
import { GuardBanner } from "../src/ui";
import SiteFooter from "../src/components/SiteFooter";

const appName = process.env.NEXT_PUBLIC_APP_NAME || "AKbet";
export const metadata = { title: appName, description: appName };
export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        {(process.env.NEXT_PUBLIC_APP_MODE === "staging" ||
          process.env.NEXT_PUBLIC_APP_ENV === "staging" ||
          process.env.NEXT_PUBLIC_SIMULATION_MODE === "true") && (
          <div className="testbar">TEST MODE · play money only · no real deposits or withdrawals · የሙከራ ሁነታ</div>
        )}
        {children}
        <SiteFooter />
        <GuardBanner />
      </body>
    </html>
  );
}
