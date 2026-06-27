import type { Metadata } from "next";
import { Unbounded, Onest, IBM_Plex_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

// House typography (Студио skin). All three carry real BASIC-Cyrillic coverage
// (U+0410..), verified by on-page render test, required since the UI is Bulgarian.
// Onest = body/UI, Unbounded = bold geometric display (headings + numerals),
// IBM Plex Mono = kickers / data / labels.
const onest = Onest({
  variable: "--font-onest",
  subsets: ["latin", "cyrillic"],
});

const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["latin", "cyrillic"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600"],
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
      className={`${onest.variable} ${unbounded.variable} ${plexMono.variable} h-full antialiased`}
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
