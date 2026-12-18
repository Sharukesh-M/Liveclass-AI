import React from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Clock,
  Download,
  Eye,
  FileText,
  Filter,
  Loader2,
  Search,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';

export const PrimaryButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { accent?: 'rose' | 'red' }
> = ({ children, className = '', accent = 'rose', ...props }) => {
  const palette =
    accent === 'red'
      ? 'bg-brand-radicalRed hover:bg-[#E42850] text-white shadow-sm'
      : 'bg-brand-roseGold hover:bg-[#A35B66] text-white shadow-sm';
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${palette} ${className}`}
    >
      {children}
    </button>
  );
};

export const SecondaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  children,
  className = '',
  ...props
}) => (
  <button
    {...props}
    className={`inline-flex items-center justify-center gap-2 rounded-xl border border-brand-teaRose bg-white px-4 py-2.5 text-sm font-medium text-ink-primary transition-all duration-150 hover:bg-brand-blush disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
  >
    {children}
  </button>
);

export const IconButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
> = ({ children, label, className = '', ...props }) => (
  <button
    {...props}
    aria-label={label}
    title={label}
    className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border border-brand-teaRose/70 bg-white text-ink-secondary transition-colors hover:bg-brand-blush hover:text-brand-roseGold disabled:opacity-40 ${className}`}
  >
    {children}
  </button>
);

export const StatusBadge: React.FC<{
  status: string;
  variant?: 'success' | 'warning' | 'danger' | 'neutral' | 'brand';
}> = ({ status, variant }) => {
  const resolved =
    variant ||
    (status === 'live' || status === 'connected' || status === 'indexed' || status === 'approved'
      ? 'success'
      : status === 'processing' || status === 'pending_review' || status === 'paused' || status === 'partially_covered'
        ? 'warning'
        : status === 'failed' || status === 'error' || status === 'unavailable' || status === 'needs_revision'
          ? 'danger'
          : status === 'completed' || status === 'covered'
            ? 'brand'
            : 'neutral');

  const classes: Record<string, string> = {
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    danger: 'bg-rose-50 text-brand-radicalRed border-brand-teaRose',
    brand: 'bg-brand-blush text-brand-roseGold border-brand-teaRose',
    neutral: 'bg-gray-100 text-ink-secondary border-gray-200',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${classes[resolved]}`}
    >
      {status === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-brand-radicalRed animate-pulse" />}
      {status.replace(/_/g, ' ')}
    </span>
  );
};

export const ProgressBar: React.FC<{ value: number; label?: string }> = ({ value, label }) => {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="w-full">
      {label && (
        <div className="mb-1 flex items-center justify-between text-xs text-ink-secondary">
          <span>{label}</span>
          <span className="font-semibold text-brand-roseGold">{clamped}%</span>
        </div>
      )}
      <div className="h-2 w-full overflow-hidden rounded-full bg-brand-blush border border-brand-teaRose/50">
        <div
          className="h-full rounded-full bg-brand-roseGold transition-all duration-300"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
};

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  sublabel?: string;
  icon: React.ReactNode;
}> = ({ label, value, sublabel, icon }) => (
  <div className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card transition-shadow hover:shadow-elevated">
    <div className="flex items-start justify-between">
      <div>
        <div className="text-xs font-medium uppercase tracking-wider text-ink-muted">{label}</div>
        <div className="mt-2 font-display text-3xl font-bold text-ink-primary">{value}</div>
        {sublabel && <div className="mt-1 text-xs text-ink-secondary">{sublabel}</div>}
      </div>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-blush text-brand-roseGold border border-brand-teaRose/60">
        {icon}
      </div>
    </div>
  </div>
);

export const SubjectCard: React.FC<{
  name: string;
  code: string;
  department?: string;
  unitCount: number;
  docCount: number;
  progressPct: number;
  onClick?: () => void;
}> = ({ name, code, department, unitCount, docCount, progressPct, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full text-left rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card transition-all hover:border-brand-roseGold hover:shadow-elevated"
  >
    <div className="flex items-center justify-between gap-2">
      <span className="rounded-lg bg-brand-blush px-2.5 py-1 text-xs font-semibold text-brand-roseGold border border-brand-teaRose/60">
        {code}
      </span>
      <span className="text-xs text-ink-muted">{unitCount} units · {docCount} PDFs</span>
    </div>
    <h4 className="mt-3 font-display text-base font-bold text-ink-primary line-clamp-1">{name}</h4>
    {department && <p className="mt-0.5 text-xs text-ink-secondary line-clamp-1">{department}</p>}
    <div className="mt-4">
      <ProgressBar value={progressPct} label="Estimated Syllabus Progress" />
    </div>
  </button>
);

export const LectureCard: React.FC<{
  title: string;
  subjectLabel: string;
  teacherName: string;
  date: string;
  durationSec: number;
  status: string;
  onOpen: () => void;
}> = ({ title, subjectLabel, teacherName, date, durationSec, status, onOpen }) => {
  const mins = Math.max(0, Math.round(durationSec / 60));
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-brand-teaRose/50 bg-white px-4 py-3.5 transition-colors hover:bg-brand-blush/35">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h4 className="truncate font-display text-sm font-semibold text-ink-primary">{title}</h4>
          <StatusBadge status={status} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <BookOpen className="h-3.5 w-3.5 text-brand-roseGold" />
            {subjectLabel || 'General'}
          </span>
          <span>{teacherName}</span>
          <span className="inline-flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5" />
            {date || 'Today'}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" />
            {mins} min
          </span>
        </div>
      </div>
      <SecondaryButton onClick={onOpen} className="px-3 py-1.5 text-xs shrink-0">
        Open
      </SecondaryButton>
    </div>
  );
};

export const DocumentCard: React.FC<{
  title: string;
  subtitle: string;
  pageCount: number;
  date: string;
  onPreview: () => void;
  onDownload: () => void;
  onDelete?: () => void;
}> = ({ title, subtitle, pageCount, date, onPreview, onDownload, onDelete }) => (
  <div className="flex items-center justify-between gap-3 rounded-xl border border-brand-teaRose/60 bg-white p-4">
    <div className="flex items-center gap-3 min-w-0">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-blush text-brand-roseGold border border-brand-teaRose/60">
        <FileText className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="truncate font-medium text-sm text-ink-primary">{title}</div>
        <div className="text-xs text-ink-muted">
          {subtitle} · {pageCount} pages · {date ? date.slice(0, 10) : ''}
        </div>
      </div>
    </div>
    <div className="flex items-center gap-1.5 shrink-0">
      <IconButton label="Preview Document" onClick={onPreview}>
        <Eye className="h-4 w-4" />
      </IconButton>
      <IconButton label="Download PDF" onClick={onDownload}>
        <Download className="h-4 w-4" />
      </IconButton>
      {onDelete && (
        <IconButton label="Delete Document" onClick={onDelete}>
          <Trash2 className="h-4 w-4 text-brand-radicalRed" />
        </IconButton>
      )}
    </div>
  </div>
);

export const AudioVisualizer: React.FC<{ level: number; active: boolean }> = ({ level, active }) => {
  const bars = 16;
  return (
    <div className="flex h-8 items-center gap-1 rounded-xl bg-brand-blush/70 px-3 border border-brand-teaRose/60">
      {Array.from({ length: bars }).map((_, idx) => {
        const wave = active ? Math.max(0.18, Math.min(1, level * (0.65 + ((idx % 5) * 0.14)))) : 0.14;
        return (
          <div
            key={idx}
            className={`w-1 rounded-full transition-all duration-100 ${
              active ? 'bg-brand-roseGold' : 'bg-brand-teaRose'
            }`}
            style={{ height: `${Math.round(wave * 24)}px` }}
          />
        );
      })}
    </div>
  );
};

export const UploadZone: React.FC<{
  accept?: string;
  label: string;
  hint: string;
  disabled?: boolean;
  onFileSelected: (file: File) => void;
}> = ({ accept = '.pdf', label, hint, disabled, onFileSelected }) => {
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (disabled) return;
        const f = e.dataTransfer.files?.[0];
        if (f) onFileSelected(f);
      }}
      onClick={() => !disabled && inputRef.current?.click()}
      className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
        dragging
          ? 'border-brand-roseGold bg-brand-blush'
          : 'border-brand-teaRose bg-brand-blush/35 hover:bg-brand-blush/65'
      } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFileSelected(f);
          e.target.value = '';
        }}
      />
      <UploadCloud className="mx-auto h-8 w-8 text-brand-roseGold" />
      <div className="mt-2 font-medium text-sm text-ink-primary">{label}</div>
      <div className="mt-1 text-xs text-ink-muted">{hint}</div>
    </div>
  );
};

export const Modal: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, title, onClose, children, maxWidthClass = 'max-w-lg' }) => (
  <AnimatePresence>
    {open && (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-ink-primary/35 backdrop-blur-[2px]"
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, y: 8 }}
          className={`relative z-10 w-full ${maxWidthClass} rounded-2xl border border-brand-teaRose bg-white p-6 shadow-elevated max-h-[88vh] overflow-y-auto`}
        >
          <div className="flex items-center justify-between border-b border-brand-teaRose/50 pb-3 mb-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">{title}</h3>
            <IconButton label="Close modal" onClick={onClose}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
          {children}
        </motion.div>
      </div>
    )}
  </AnimatePresence>
);

export const ConfirmationDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  loading = false,
  onConfirm,
  onCancel,
}) => (
  <Modal open={open} title={title} onClose={() => !loading && onCancel()} maxWidthClass="max-w-md">
    <p className="text-sm text-ink-secondary leading-relaxed">{message}</p>
    <div className="mt-6 flex justify-end gap-3">
      <SecondaryButton onClick={onCancel} disabled={loading}>
        Cancel
      </SecondaryButton>
      <PrimaryButton accent={danger ? 'red' : 'rose'} onClick={onConfirm} disabled={loading}>
        {loading ? 'Processing...' : confirmLabel}
      </PrimaryButton>
    </div>
  </Modal>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-brand-teaRose bg-brand-blush/30 px-6 py-12 text-center">
    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-brand-roseGold border border-brand-teaRose/70 mb-3">
      {icon}
    </div>
    <h4 className="font-display text-base font-bold text-ink-primary">{title}</h4>
    <p className="mt-1 max-w-sm text-sm text-ink-secondary">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const LoadingState: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-ink-secondary">
    <Loader2 className="h-5 w-5 animate-spin text-brand-roseGold" />
    <span>{label}</span>
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="rounded-2xl border border-brand-teaRose bg-rose-50/60 p-5 text-sm text-ink-primary">
    <div className="flex items-center gap-2 font-semibold text-brand-radicalRed">
      <AlertCircle className="h-4 w-4" />
      <span>Action Needed</span>
    </div>
    <p className="mt-1 text-ink-secondary">{message}</p>
    {onRetry && (
      <SecondaryButton onClick={onRetry} className="mt-3 px-3 py-1.5 text-xs">
        Retry
      </SecondaryButton>
    )}
  </div>
);

export const SearchBar: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}> = ({ value, onChange, placeholder = 'Search...' }) => (
  <div className="relative flex-1 min-w-[200px]">
    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full rounded-xl border border-brand-teaRose/80 bg-white py-2 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-muted focus:border-brand-roseGold focus:outline-none"
    />
  </div>
);

export const FilterDropdown: React.FC<{
  value: string;
  onChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
  label?: string;
}> = ({ value, onChange, options, label }) => (
  <div className="inline-flex items-center gap-2 rounded-xl border border-brand-teaRose/80 bg-white px-3 py-2 text-sm">
    <Filter className="h-3.5 w-3.5 text-brand-roseGold" />
    {label && <span className="text-xs text-ink-muted">{label}:</span>}
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-transparent text-sm text-ink-primary focus:outline-none"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  </div>
);

export const DataTable: React.FC<{
  headers: string[];
  rows: React.ReactNode[][];
}> = ({ headers, rows }) => (
  <div className="overflow-x-auto rounded-2xl border border-brand-teaRose/70 bg-white shadow-card">
    <table className="w-full border-collapse text-left text-sm">
      <thead>
        <tr className="border-b border-brand-teaRose/60 bg-brand-blush/60 text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          {headers.map((h, i) => (
            <th key={i} className="px-4 py-3">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-brand-teaRose/35">
        {rows.map((cells, rIdx) => (
          <tr key={rIdx} className="hover:bg-brand-blush/25 transition-colors">
            {cells.map((cell, cIdx) => (
              <td key={cIdx} className="px-4 py-3 text-ink-primary">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
