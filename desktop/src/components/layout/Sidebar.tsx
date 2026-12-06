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

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-lecture', label: 'New Lecture', icon: PlusCircle },
  { id: 'live-classroom', label: 'Live Classroom', icon: Radio },
  { id: 'subjects', label: 'Subjects', icon: BookOpen },
  { id: 'documents-library', label: 'Syllabus & Textbooks', icon: BookMarked },
  { id: 'lecture-history', label: 'Lecture History', icon: History },
  { id: 'generated-documents', label: 'Generated Documents', icon: FileText },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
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

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              title={collapsed ? item.label : undefined}
              className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all ${
                active
                  ? 'bg-brand-teaRose/55 text-ink-primary font-semibold'
                  : 'text-ink-secondary hover:bg-white/70 hover:text-ink-primary'
              }`}
            >
              {active && (
                <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-brand-roseGold" />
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
      </nav>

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
