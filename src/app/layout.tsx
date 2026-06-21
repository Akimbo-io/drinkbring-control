import type { Metadata } from "next";
import { Manrope, IBM_Plex_Mono, Alegreya } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

// House typography. All three carry real BASIC-Cyrillic coverage (U+0410..), verified
// by on-page render test. Manrope = body/UI, Alegreya = serif display, IBM Plex Mono =
// labels/numbers. (Hanken Grotesk was rejected: it only ships cyrillic-ext, so basic
// Bulgarian silently fell back.)
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin", "cyrillic"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600"],
});

const alegreya = Alegreya({
  variable: "--font-alegreya",
  subsets: ["latin", "cyrillic"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: "DrinkBring Control",
  description:
    "Командният център за DrinkBring.com: каталог, конкуренти, социални, експорт.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="bg"
      className={`${manrope.variable} ${plexMono.variable} ${alegreya.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-ink text-cream">
        {children}
        <Toaster
          theme="light"
          position="bottom-right"
          toastOptions={{
            classNames: {
              toast:
                "bg-surface border border-line text-cream rounded-md shadow-lg",
              description: "text-cream-muted",
              actionButton: "bg-brass text-white",
            },
          }}
        />
      </body>
    </html>
  );
}
