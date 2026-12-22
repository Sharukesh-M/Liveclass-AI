import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Header } from '@/components/layout/Header';
import { Sidebar } from '@/components/layout/Sidebar';
import { Modal } from '@/components/ui/DesignSystem';
import { ToastProvider, useToast } from '@/components/ui/ToastContext';
import { DashboardPage } from '@/pages/DashboardPage';
import { DocumentsLibraryPage } from '@/pages/DocumentsLibraryPage';
import { GeneratedDocumentsPage } from '@/pages/GeneratedDocumentsPage';
import { HelpPage } from '@/pages/HelpPage';
import { LectureHistoryPage } from '@/pages/LectureHistoryPage';
import { LiveClassroomPage } from '@/pages/LiveClassroomPage';
import { NewLecturePage } from '@/pages/NewLecturePage';
import { QuestionBankPage } from '@/pages/QuestionBankPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { SubjectsPage } from '@/pages/SubjectsPage';
import { ProjectorView } from '@/projector/ProjectorView';
import { api } from '@/services/api';
import type { PageId } from '@/types/liveclass';

function parseProjectorRoute(): { isProjector: boolean; sessionId: string | null } {
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  if (hash.startsWith('#projector') || hash.startsWith('#/projector') || search.includes('mode=projector')) {
    const queryStr = hash.includes('?') ? hash.split('?')[1] : search.replace(/^\?/, '');
    const params = new URLSearchParams(queryStr);
    return { isProjector: true, sessionId: params.get('sessionId') };
  }
  return { isProjector: false, sessionId: null };
}

const AppShell: React.FC = () => {
  const { notify } = useToast();
  const [routeInfo, setRouteInfo] = useState(parseProjectorRoute);
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeSessionTitle, setActiveSessionTitle] = useState<string>('');
  const [hasLiveSession, setHasLiveSession] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');

  const [backendConnected, setBackendConnected] = useState(false);
  const [aiProviderLabel, setAiProviderLabel] = useState('Ollama');
  const [teacherName, setTeacherName] = useState('Teacher');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<string[]>([]);

  useEffect(() => {
    const onHashChange = () => setRouteInfo(parseProjectorRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const refreshSystemSummary = useCallback(async () => {
    try {
      await api.health();
      setBackendConnected(true);
      const [providers, settings] = await Promise.all([api.listProviders(), api.getSettings()]);
      const def = providers.find((p) => p.is_default) || providers[0];
      if (def) {
        setAiProviderLabel(`${def.provider.toUpperCase()} · ${def.default_model}`);
      }
      const gen = (settings.general || {}) as Record<string, string>;
      if (gen.default_teacher_name) setTeacherName(gen.default_teacher_name);
    } catch {
      setBackendConnected(false);
    }
  }, []);

  useEffect(() => {
    refreshSystemSummary();
    const interval = setInterval(refreshSystemSummary, backendConnected ? 15000 : 3000);
    return () => clearInterval(interval);
  }, [refreshSystemSummary, backendConnected]);

  // Listen to Electron display hotplug
  useEffect(() => {
    if (!window.liveclassElectron?.onDisplaysChanged) return;
    return window.liveclassElectron.onDisplaysChanged((displays) => {
      const msg = `Display configuration updated (${displays.length} screen${displays.length === 1 ? '' : 's'} detected).`;
      setNotifications((prev) => [msg, ...prev.slice(0, 9)]);
      notify('info', 'Display Updated', msg);
    });
  }, [notify]);

  if (routeInfo.isProjector) {
    return <ProjectorView initialSessionId={routeInfo.sessionId} />;
  }

  const handleOpenLecture = async (sessionId: string) => {
    setActiveSessionId(sessionId);
    try {
      const detail = await api.getLectureDetail(sessionId);
      setActiveSessionTitle(detail.session.title);
      setHasLiveSession(detail.session.status === 'live' || detail.session.status === 'paused');
    } catch {
      setActiveSessionTitle('');
      setHasLiveSession(false);
    }
    setActivePage('live-classroom');
  };

  const handleLectureStarted = async (
    sessionId: string,
    openProjector: boolean,
    displayId: string,
  ) => {
    await handleOpenLecture(sessionId);
    if (openProjector) {
      if (window.liveclassElectron?.openProjector) {
        await window.liveclassElectron.openProjector({
          sessionId,
          displayId,
          fullscreen: true,
        });
      }
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface-warm text-ink-primary">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        hasLiveSession={hasLiveSession}
      />

      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        <Header
          activePage={activePage}
          activeSessionTitle={activeSessionTitle}
          backendConnected={backendConnected}
          aiProviderLabel={aiProviderLabel}
          teacherName={teacherName}
          globalSearch={globalSearch}
          onGlobalSearchChange={setGlobalSearch}
          onNavigate={setActivePage}
          notificationCount={notifications.length}
          onOpenNotifications={() => setNotificationsOpen(true)}
        />

        <main className="flex-1 overflow-y-auto px-6 py-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              className="h-full"
            >
              {activePage === 'dashboard' && (
                <DashboardPage
                  onNavigate={setActivePage}
                  onOpenLecture={handleOpenLecture}
                  onOpenSubject={(id) => {
                    setSelectedSubjectId(id);
                    setActivePage('subjects');
                  }}
                  teacherName={teacherName}
                />
              )}
              {activePage === 'new-lecture' && (
                <NewLecturePage
                  onLectureStarted={handleLectureStarted}
                  onCancel={() => setActivePage('dashboard')}
                  onNavigate={setActivePage}
                />
              )}
              {activePage === 'live-classroom' && (
                <LiveClassroomPage
                  sessionId={activeSessionId}
                  onSessionCompleted={() => {
                    setHasLiveSession(false);
                    setActivePage('reports');
                  }}
                  onStartNewClick={() => setActivePage('new-lecture')}
                  onNavigate={setActivePage}
                />
              )}
              {activePage === 'subjects' && <SubjectsPage initialSubjectId={selectedSubjectId} />}
              {activePage === 'question-bank' && <QuestionBankPage initialSubjectId={selectedSubjectId} />}
              {activePage === 'documents-library' && <DocumentsLibraryPage />}
              {activePage === 'lecture-history' && (
                <LectureHistoryPage
                  initialSearch={globalSearch}
                  onOpenLecture={handleOpenLecture}
                />
              )}
              {activePage === 'generated-documents' && <GeneratedDocumentsPage />}
              {activePage === 'reports' && <ReportsPage />}
              {activePage === 'settings' && <SettingsPage onSettingsSaved={refreshSystemSummary} />}
              {activePage === 'help' && <HelpPage />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <Modal
        open={notificationsOpen}
        title="System Notifications"
        onClose={() => setNotificationsOpen(false)}
        maxWidthClass="max-w-md"
      >
        {notifications.length === 0 ? (
          <p className="text-sm text-ink-muted py-4 text-center">No new classroom alerts.</p>
        ) : (
          <div className="space-y-2">
            {notifications.map((n, i) => (
              <div
                key={i}
                className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/40 px-3.5 py-2.5 text-xs text-ink-primary"
              >
                {n}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <AppShell />
  </ToastProvider>
);

export default App;
