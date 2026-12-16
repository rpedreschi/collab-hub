import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Geist } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Collaboration Hub",
  description: "Make decisions together, fairly.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#faf9f7",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full">
        <header className="sticky top-0 z-10 border-b border-stone-200 bg-[--background]/90 backdrop-blur">
          <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-3">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              Collaboration Hub
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-xl px-4 pb-24 pt-4">
          <Suspense fallback={<p className="pt-6 text-stone-400">Loading…</p>}>{children}</Suspense>
        </main>
      </body>
    </html>
  );
}
