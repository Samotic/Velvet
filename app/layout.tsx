import type { Metadata, Viewport } from 'next';
import { Barlow_Condensed, DM_Serif_Display, Inter } from 'next/font/google';

import { AuthProvider } from '@/components/auth/AuthProvider';
import { ToastProvider } from '@/components/Toast';
import { THEME_SCRIPT } from '@/lib/themeScript';

import './globals.css';

/* The three families embedded in velvet-animated.pdf, self-hosted by next/font
   so there's no render-blocking request and no layout shift. Weights are the
   ones the design actually uses — see the type scale in CLAUDE.md. */

/** UI: nav, body copy, meta, chips, labels. Light 300 → SemiBold 600. */
const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--font-inter',
  display: 'swap',
});

/** Editorial display: the hero title and poster fallback letters. The italic is
    load-bearing — the second word of every hero title is set in it. */
const dmSerif = DM_Serif_Display({
  subsets: ['latin'],
  weight: '400',
  style: ['normal', 'italic'],
  variable: '--font-serif',
  display: 'swap',
});

/** Condensed numerics: the VELVET wordmark, stat figures, rank labels. */
const barlow = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['600', '900'],
  variable: '--font-condensed',
  display: 'swap',
});

/**
 * The site's own origin, for absolute URLs in metadata.
 *
 * Open Graph images must be absolute: a crawler fetching a share card has no
 * page to resolve `/opengraph-image.png` against. With `metadataBase` set, Next
 * makes the file-convention images below absolute on its own.
 *
 * Set `NEXT_PUBLIC_SITE_URL` in Vercel to the deployed origin; the fallback is
 * only right for this project's own domain.
 */
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://velvetapp.app';

/*
 * The icons themselves are not listed here. Next 14 picks them up from the
 * file names in this directory — `favicon.ico`, `icon.png`, `apple-icon.png`
 * and `opengraph-image.png` — and emits the <link> and <meta> tags, hashed and
 * with their size and type filled in. Naming them again in `icons` would be a
 * second source of truth that can disagree with the files.
 */
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: 'Velvet — Rate what you watch',
  description:
    'Velvet is a movie rating app: discover films, rate them, write reviews, and track what you watch.',
  openGraph: {
    type: 'website',
    siteName: 'Velvet',
    title: 'Velvet — Rate what you watch',
    description:
      'Velvet is a movie rating app: discover films, rate them, write reviews, and track what you watch.',
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Velvet — Rate what you watch',
    description:
      'Velvet is a movie rating app: discover films, rate them, write reviews, and track what you watch.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#07071a',
};

/**
 * Root layout: fonts, theme and providers only.
 *
 * The nav deliberately does **not** live here — it belongs to `(app)/layout.tsx`.
 * Keeping it out is what makes the auth screens genuinely full-bleed: a sign-in
 * page with a navigation bar above it is not a sign-in page.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the theme script sets data-theme on <html>
    // before React hydrates, so the attribute legitimately differs from the
    // server's markup. It covers this element's attributes only.
    <html
      lang="en"
      className={`${inter.variable} ${dmSerif.variable} ${barlow.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Light / Dark, applied before first paint so a reload never flashes
            the other palette. See lib/theme.ts. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
