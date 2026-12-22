import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'LIVECLASS AI — Turn Live Lectures into Structured Knowledge',
  description:
    'Teacher-controlled, syllabus-aware desktop classroom assistant with real-time lecture documentation, textbook-grounded RAG, and projector synchronization.',
  icons: {
    icon: '/icon.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${inter.className} bg-white text-slate-900 antialiased`}>{children}</body>
    </html>
  );
}
