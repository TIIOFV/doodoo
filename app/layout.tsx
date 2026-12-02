import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { ThemeProvider } from './contexts/ThemeContext';
import { PwaProvider } from './components/PwaProvider';
import './globals.css';

const portalFont = localFont({
  src: './fonts/InterVariable.woff2',
  variable: '--font-portal',
  weight: '100 900',
  display: 'swap',
  fallback: ['Arial', 'sans-serif'],
  adjustFontFallback: 'Arial',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b1120' },
  ],
};

export const metadata: Metadata = {
  title: 'Doo Doo - Portal Corporativo',
  description: 'Portal Corporativo integrado de conversas, tarefas, agenda e anotações.',
  applicationName: 'Doo Doo',
  appleWebApp: {
    capable: true,
    title: 'Doo Doo',
    statusBarStyle: 'default',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={portalFont.variable}>
      {/* Meta tags exigidas para comportamento PWA nativo no iPhone/Android */}
      <head>
        <meta name="color-scheme" content="light dark" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <meta name="mobile-web-app-capable" content="yes" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
      </head>
      <body>
        <ThemeProvider>
          <PwaProvider>{children}</PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
