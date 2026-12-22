import React from 'react';
import { Bell, Cpu, Search, Settings, User, Wifi, WifiOff } from 'lucide-react';
import type { PageId } from '@/types/liveclass';

interface HeaderProps {
  activePage: PageId;
  activeSessionTitle?: string;
  backendConnected: boolean;
  aiProviderLabel: string;
  teacherName: string;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  onNavigate: (page: PageId) => void;
  notificationCount: number;
  onOpenNotifications: () => void;
}

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'Dashboard',
  'new-lecture': 'New Lecture Configuration',
  'live-classroom': 'Live Classroom Control Centre',
  subjects: 'Subjects & Units',
  'documents-library': 'Syllabus & Textbooks',
  'lecture-history': 'Lecture History',
  'question-bank': 'Question Bank',
  'generated-documents': 'Generated Documents',
  reports: 'Institutional Reports',
  settings: 'Settings',
  help: 'Help & Support',
};

export const Header: React.FC<HeaderProps> = ({
  activePage,
  activeSessionTitle,
  backendConnected,
  aiProviderLabel,
  teacherName,
  globalSearch,
  onGlobalSearchChange,
  onNavigate,
  notificationCount,
  onOpenNotifications,
}) => {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-brand-teaRose/60 bg-white px-6">
      {/* Breadcrumb + Current Page Title */}
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs text-ink-muted">
          <span>LIVECLASS AI</span>
          <span>/</span>
          <span className="text-brand-roseGold font-medium">{PAGE_TITLES[activePage]}</span>
          {activeSessionTitle && (
            <>
              <span>/</span>
              <span className="truncate max-w-[200px] text-ink-secondary">{activeSessionTitle}</span>
            </>
          )}
        </div>
        <h1 className="font-display text-base font-bold text-ink-primary truncate">
          {PAGE_TITLES[activePage]}
        </h1>
      </div>

      {/* Right Utility Cluster */}
      <div className="flex items-center gap-3">
        <div className="relative hidden md:block w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={globalSearch}
            onChange={(e) => onGlobalSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && globalSearch.trim()) {
                onNavigate('lecture-history');
              }
            }}
            placeholder="Search lectures or docs..."
            className="w-full rounded-xl border border-brand-teaRose/70 bg-brand-blush/35 py-1.5 pl-8 pr-3 text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand-roseGold focus:bg-white focus:outline-none"
          />
        </div>

        {/* Backend Status */}
        <div
          className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
            backendConnected
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-brand-teaRose bg-rose-50 text-brand-radicalRed'
          }`}
        >
          {backendConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          <span>{backendConnected ? 'Backend Live' : 'Offline'}</span>
        </div>

        {/* AI Provider Status */}
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-brand-beige/60 bg-brand-blush/50 px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-brand-blush"
          title="Configure AI Provider"
        >
          <Cpu className="h-3.5 w-3.5 text-brand-roseGold" />
          <span>{aiProviderLabel}</span>
        </button>

        {/* Notifications */}
        <button
          type="button"
          onClick={onOpenNotifications}
          aria-label="Notifications"
          className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-brand-teaRose/70 bg-white text-ink-secondary hover:bg-brand-blush hover:text-brand-roseGold"
        >
          <Bell className="h-4 w-4" />
          {notificationCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-radicalRed px-1 text-[10px] font-bold text-white">
              {notificationCount}
            </span>
          )}
        </button>

        {/* Settings shortcut */}
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          aria-label="Settings"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-brand-teaRose/70 bg-white text-ink-secondary hover:bg-brand-blush hover:text-brand-roseGold"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* Teacher Profile Pill */}
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="hidden sm:flex items-center gap-2 rounded-xl border border-brand-teaRose/70 bg-brand-blush/45 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-brand-blush"
        >
          <User className="h-3.5 w-3.5 text-brand-roseGold" />
          <span className="max-w-[100px] truncate">{teacherName || 'Teacher'}</span>
        </button>
      </div>
    </header>
  );
};
