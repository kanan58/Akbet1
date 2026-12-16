import type { ReactNode } from "react";
import "./globals.css";
import "../src/modern.css";
import { GuardBanner } from "../src/ui";
import SiteFooter from "../src/components/SiteFooter";
import NetworkMode from "../src/components/NetworkMode";

const appName = process.env.NEXT_PUBLIC_APP_NAME || "AKbet";
// Icons and manifest are small WebP/PNG files in public/ (brand logo), served from our own host.
export const metadata = {
  title: appName,
  description: appName,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon-192.webp", sizes: "192x192", type: "image/webp" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};
export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const, themeColor: "#090e1c" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>
        {(process.env.NEXT_PUBLIC_APP_MODE === "staging" ||
          process.env.NEXT_PUBLIC_APP_ENV === "staging" ||
          process.env.NEXT_PUBLIC_SIMULATION_MODE === "true") && (
          <div className="testbar">TEST MODE · play money only · no real deposits or withdrawals · የሙከራ ሁነታ</div>
        )}
        <NetworkMode />
        {children}
        <SiteFooter />
        <GuardBanner />
      </body>
    </html>
  );
}
