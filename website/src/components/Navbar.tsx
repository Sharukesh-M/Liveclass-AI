'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import { useState } from 'react';

const NAV_LINKS = [
  { href: '/#features', label: 'Features' },
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/#preview', label: 'Preview' },
  { href: '/download', label: 'Download' },
  { href: '/#installation', label: 'Install Guide' },
  { href: '/privacy', label: 'Privacy' },
];

export function Navbar() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-3">
          <Image src="/icon.png" alt="LIVECLASS AI Logo" width={36} height={36} className="rounded-lg shadow-sm" />
          <div>
            <span className="text-lg font-bold tracking-tight text-slate-900">LIVECLASS AI</span>
            <span className="ml-2 hidden rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 sm:inline-block">
              Desktop Edition
            </span>
          </div>
        </Link>

        <nav className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-slate-600 transition-colors hover:text-violet-700"
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/download"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700"
          >
            Download for Windows
          </Link>
        </nav>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 md:hidden"
          aria-label="Toggle navigation menu"
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {open && (
        <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="rounded-md px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/download"
              onClick={() => setOpen(false)}
              className="mt-1 rounded-lg bg-slate-900 px-4 py-2.5 text-center text-sm font-semibold text-white"
            >
              Download for Windows
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
