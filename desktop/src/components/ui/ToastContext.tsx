import React, { createContext, useCallback, useContext, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

interface ToastItem {
  id: string;
  kind: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

interface ToastContextValue {
  notify: (kind: ToastItem['kind'], title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue>({ notify: () => {} });

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((kind: ToastItem['kind'], title: string, message?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, kind, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2 pointer-events-none">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-brand-teaRose bg-white p-3.5 shadow-elevated"
            >
              {t.kind === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              ) : t.kind === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-brand-radicalRed mt-0.5" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-brand-roseGold mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-ink-primary">{t.title}</div>
                {t.message && <div className="mt-0.5 text-xs text-ink-secondary">{t.message}</div>}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-ink-muted hover:text-ink-primary"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

export function useToast() {
  return useContext(ToastContext);
}
