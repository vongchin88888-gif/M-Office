import type { Metadata } from 'next';
import { Noto_Sans_Lao } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';

const notoSansLao = Noto_Sans_Lao({
  subsets: ['lao', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-noto-lao',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'M-Office | LHSE Enterprise Digital Office System',
  description: 'M-Office Digital Office Platform for Lao State Enterprise Holding (LHSE)',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="lo" className={notoSansLao.variable} suppressHydrationWarning>
      <body className="font-sans antialiased bg-[#F1F5F9] dark:bg-[#0B1324] text-slate-900 dark:text-slate-100">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
