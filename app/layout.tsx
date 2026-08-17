import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/lib/hooks/useWallet";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tip Jar — Stellar Testnet",
  description:
    "Send XLM tips two ways on Stellar Testnet: a classic payment, or a Soroban smart contract jar that records every tip on-chain.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        {/* The wallet provider must wrap everything that touches Freighter,
            and is itself a client component. */}
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
