import React from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  History,
  LayoutDashboard,
  PlusCircle,
  Radio,
  Settings,
} from 'lucide-react';
import type { PageId } from '@/types/liveclass';

interface SidebarProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  hasLiveSession: boolean;
}

const PRIMARY_GROUPS: Array<{
  section: string;
  items: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    section: '1. Classroom',
    items: [
      { id: 'dashboard', label: 'Classroom Hub', icon: LayoutDashboard },
      { id: 'new-lecture', label: 'New Lecture', icon: PlusCircle },
      { id: 'live-classroom', label: 'Live Classroom', icon: Radio },
    ],
  },
  {
    section: '2. Teaching Materials',
    items: [
      { id: 'subjects', label: 'Subjects & Syllabus', icon: BookOpen },
      { id: 'documents-library', label: 'Textbooks & PYQs', icon: BookMarked },
    ],
  },
  {
    section: '3. Lecture History',
    items: [
      { id: 'lecture-history', label: 'Past Lectures', icon: History },
      { id: 'generated-documents', label: 'PDF Exports', icon: FileText },
      { id: 'reports', label: 'Coverage Reports', icon: BarChart3 },
    ],
  },
];

const UTILITY_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'settings', label: 'Settings & Preferences', icon: Settings },
  { id: 'help', label: 'Help & Support', icon: HelpCircle },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  collapsed,
  onToggleCollapse,
  hasLiveSession,
}) => {
  return (
    <aside
      className={`flex h-full flex-col border-r border-brand-teaRose/70 bg-brand-blush/55 transition-all duration-200 ${
        collapsed ? 'w-[74px]' : 'w-[248px]'
      }`}
    >
      {/* Brand Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-brand-teaRose/50">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-roseGold text-white font-display font-extrabold text-sm shadow-sm">
            LC
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-display text-sm font-extrabold tracking-tight text-ink-primary">
                LIVECLASS AI
              </div>
              <div className="text-[11px] font-medium text-brand-roseGold">Smart Classroom</div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="rounded-lg p-1.5 text-ink-secondary hover:bg-brand-teaRose/35 hover:text-brand-roseGold"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Three-Section Teacher-Centric Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {PRIMARY_GROUPS.map((group) => (
          <div key={group.section} className="space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-brand-roseGold">
                {group.section}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  title={collapsed ? item.label : undefined}
                  className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium transition-all ${
                    active
                      ? 'bg-brand-teaRose/55 text-ink-primary font-semibold'
                      : 'text-ink-secondary hover:bg-white/70 hover:text-ink-primary'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-brand-roseGold" />
                  )}
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-brand-roseGold' : 'text-ink-muted'
                    }`}
                  />
                  {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {item.id === 'live-classroom' && hasLiveSession && (
                    <span className="h-2 w-2 rounded-full bg-brand-radicalRed animate-pulse" />
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Secondary Utility Controls */}
      <div className="border-t border-brand-teaRose/50 px-3 py-2 space-y-1">
        {UTILITY_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              title={collapsed ? item.label : undefined}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                active
                  ? 'bg-brand-teaRose/55 text-ink-primary font-semibold'
                  : 'text-ink-muted hover:bg-white/70 hover:text-ink-primary'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-brand-roseGold' : 'text-ink-muted'}`} />
              {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
            </button>
          );
        })}
      </div>

      {/* Bottom Subtle Academic Badge */}
      {!collapsed && (
        <div className="m-3 rounded-xl border border-brand-beige/50 bg-white/80 p-3 text-xs">
          <div className="font-semibold text-ink-primary">Academic Edition</div>
          <div className="mt-0.5 text-ink-muted">Textbook-Grounded · Local-First</div>
        </div>
      )}
    </aside>
  );
};
