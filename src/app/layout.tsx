import { MotionConfig } from "motion/react";
import type { Metadata, Viewport } from "next";
import { Fraunces, Hanken_Grotesk, IBM_Plex_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { DetailProvider } from "@/components/DetailDrawer";
import { SiteHeader } from "@/components/SiteHeader";
import { Toasts } from "@/components/Toasts";
import "./globals.css";

const display = Fraunces({
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz", "SOFT"],
  display: "swap",
  variable: "--font-display-face",
  fallback: ["Iowan Old Style", "Georgia", "serif"],
});

const sans = Hanken_Grotesk({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans-face",
  fallback: ["Helvetica Neue", "Arial", "sans-serif"],
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-mono-face",
  fallback: ["ui-monospace", "Menlo", "monospace"],
});

export const metadata: Metadata = {
  title: { default: "Grain — find your eye", template: "%s — Grain" },
  description:
    "A visual way for interior designers to discover and articulate their taste: react to real pieces, watch a profile form, then browse the catalog through it.",
};

export const viewport: Viewport = {
  themeColor: "#f4efe6",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="btn btn-primary sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50"
        >
          Skip to content
        </a>
        <MotionConfig reducedMotion="user">
          <DetailProvider>
            <SiteHeader />
            <main id="main">{children}</main>
          </DetailProvider>
        </MotionConfig>
        <Toasts />
      </body>
    </html>
  );
}
