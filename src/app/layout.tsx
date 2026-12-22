import type { Metadata, Viewport } from "next";
import { Bebas_Neue, Manrope } from "next/font/google";
import "./globals.css";

const bebasNeue = Bebas_Neue({
  weight: "400",
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bebas",
});

const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  title: {
    default: "Cinewood — Watch Movies & TV Series Online in HD",
    template: "%s · Cinewood",
  },
  description:
    "Watch movies and TV series online on Cinewood. Discover trending titles, browse curated collections and genres, and stream in HD.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  openGraph: {
    title: "Cinewood — Watch Movies & TV Series Online in HD",
    description:
      "Watch movies and TV series online on Cinewood. Discover trending titles, browse curated collections and genres, and stream in HD.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#06070b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${bebasNeue.variable} ${manrope.variable}`}
    >
      <head>
        <link rel="preconnect" href="https://image.tmdb.org" />
        <link rel="preconnect" href="https://s3.cinewood.co.uk" />
        <link
          rel="dns-prefetch"
          href="https://pagead2.googlesyndication.com"
        />
        <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2266018592212333"
          crossOrigin="anonymous"
        ></script>
      </head>
      <body>{children}</body>
    </html>
  );
}
