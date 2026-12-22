import React, { useEffect, useState } from 'react';
import {
  Building2,
  Cpu,
  Database,
  FileText,
  HardDrive,
  Info,
  Mic,
  Monitor,
  Save,
  Search,
  Settings,
  Shield,
  Sliders,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { useWavRecorder } from '@/hooks/useWavRecorder';
import { api } from '@/services/api';
import type { AIProviderConfigItem, AudioDeviceItem, VoiceProfileItem } from '@/types/liveclass';

type SettingsSection =
  | 'teacher_preferences'
  | 'general'
  | 'institution'
  | 'audio'
  | 'voice'
  | 'ai'
  | 'rag'
  | 'projector'
  | 'documents'
  | 'storage'
  | 'privacy'
  | 'about';

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'teacher_preferences', label: 'Teacher Preferences', icon: Sliders },
  { id: 'general', label: 'General', icon: Settings },
  { id: 'institution', label: 'Institution & ERP', icon: Building2 },
  { id: 'audio', label: 'Audio', icon: Mic },
  { id: 'voice', label: 'Teacher Voice', icon: UserCheck },
  { id: 'ai', label: 'AI Providers', icon: Cpu },
  { id: 'rag', label: 'RAG Configuration', icon: Search },
  { id: 'projector', label: 'Projector', icon: Monitor },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'storage', label: 'Storage & Backup', icon: HardDrive },
  { id: 'privacy', label: 'Privacy', icon: Shield },
  { id: 'about', label: 'About', icon: Info },
];

export const SettingsPage: React.FC<{ onSettingsSaved?: () => void }> = ({ onSettingsSaved }) => {
  const { notify } = useToast();
  const recorder = useWavRecorder();
  const [section, setSection] = useState<SettingsSection>('teacher_preferences');
  const [showTechnical, setShowTechnical] = useState(false);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Record<string, Record<string, unknown>>>({});
  const [providers, setProviders] = useState<AIProviderConfigItem[]>([]);
  const [devices, setDevices] = useState<AudioDeviceItem[]>([]);
  const [profiles, setProfiles] = useState<VoiceProfileItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null);

  // Temporary input buffers for masked secrets
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({});
  const [erpTokenInput, setErpTokenInput] = useState('');
  const [enrollingName, setEnrollingName] = useState('');
  const [voiceConsent, setVoiceConsent] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [sData, pData, aData, vData, dData] = await Promise.all([
        api.getSettings(),
        api.listProviders(),
        api.getAudioDevices(),
        api.listVoiceProfiles(),
        api.getDiagnostics(),
      ]);
      setSettings(sData);
      setProviders(pData);
      setDevices(aData.devices);
      setProfiles(vData);
      setDiagnostics(dData);
    } catch (err) {
      notify('error', 'Failed to load settings', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateGroup = (group: string, key: string, value: unknown) => {
    setSettings((prev) => ({
      ...prev,
      [group]: {
        ...(prev[group] || {}),
        [key]: value,
      },
    }));
  };

  const handleSaveSettings = async () => {
    try {
      const payload = structuredClone(settings);
      if (erpTokenInput.trim()) {
        payload.erp = { ...(payload.erp || {}), auth_token: erpTokenInput.trim() };
      }
      const updated = await api.updateSettings(payload);
      setSettings(updated);
      setErpTokenInput('');
      onSettingsSaved?.();
      notify('success', 'Settings Saved', 'Configuration persisted securely.');
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : '');
    }
  };

  if (loading) return <LoadingState label="Loading settings..." />;

  const gen = (settings.general || {}) as Record<string, unknown>;
  const aud = (settings.audio || {}) as Record<string, unknown>;
  const rag = (settings.rag || {}) as Record<string, unknown>;
  const proj = (settings.projector || {}) as Record<string, unknown>;
  const doc = (settings.document || {}) as Record<string, unknown>;
  const erp = (settings.erp || {}) as Record<string, unknown>;
  const priv = (settings.privacy || {}) as Record<string, unknown>;
  const tPrefs = (settings.teacher_preferences || {}) as Record<string, unknown>;
  const storageInfo = (diagnostics?.storage || {}) as Record<string, unknown>;
  const dbInfo = (diagnostics?.database || {}) as Record<string, unknown>;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Secondary Settings Navigation */}
      <aside className="rounded-2xl border border-brand-teaRose/70 bg-white p-3 shadow-card lg:col-span-3 h-fit space-y-1">
        {SECTIONS.filter((s) => showTechnical || !['ai', 'rag', 'storage', 'privacy', 'institution'].includes(s.id)).map((s) => {
          const Icon = s.icon;
          const active = section === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'bg-brand-teaRose/55 text-ink-primary font-semibold'
                  : 'text-ink-secondary hover:bg-brand-blush/50'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-brand-roseGold' : 'text-ink-muted'}`} />
              {s.label}
            </button>
          );
        })}
        <div className="pt-2 mt-2 border-t border-brand-teaRose/40">
          <button
            type="button"
            onClick={() => setShowTechnical((v) => !v)}
            className="w-full rounded-xl px-3 py-2 text-left text-[11px] font-semibold text-brand-roseGold hover:bg-brand-blush/50"
          >
            {showTechnical ? 'Hide Technical Settings' : 'Advanced / Technical Settings...'}
          </button>
        </div>
      </aside>

      {/* Active Settings Panel */}
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card lg:col-span-9 space-y-5">
        {section === 'teacher_preferences' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">
              Teacher Classroom &amp; Visualization Preferences
            </h3>
            <p className="text-xs text-ink-muted">
              Saved across sessions for live classroom adaptation, board sizing, and concept completion confirmation.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Visualization Control</label>
                <select
                  value={String(tPrefs.visualization_mode || 'automatic')}
                  onChange={(e) => updateGroup('teacher_preferences', 'visualization_mode', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="automatic">Automatic (PTAVO Context-Driven)</option>
                  <option value="manual">Manual Teacher Triggered</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Preferred Visualization Style</label>
                <select
                  value={String(tPrefs.preferred_viz_style || 'concept_map')}
                  onChange={(e) => updateGroup('teacher_preferences', 'preferred_viz_style', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="concept_map">Progressive Concept Map</option>
                  <option value="diagram_first">Diagram / Flowchart First</option>
                  <option value="balanced">Balanced Notes + Diagrams</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Content Density</label>
                <select
                  value={String(tPrefs.content_density || 'balanced')}
                  onChange={(e) => updateGroup('teacher_preferences', 'content_density', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="compact">Compact Classroom Cards</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed Academic Reference</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Projector Text Size</label>
                <select
                  value={String(tPrefs.text_size || 'large')}
                  onChange={(e) => updateGroup('teacher_preferences', 'text_size', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="standard">Standard</option>
                  <option value="large">Large Classroom</option>
                  <option value="projector_xl">Extra-Large Hall Projection</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Display Layout Mode</label>
                <select
                  value={String(tPrefs.display_layout || 'hybrid')}
                  onChange={(e) => updateGroup('teacher_preferences', 'display_layout', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="hybrid">Hybrid Adaptive (AI + Voice)</option>
                  <option value="split_board">Split Notes &amp; Concept Graph</option>
                  <option value="focus_visual">Visual-First Projector</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Screen Transition Speed</label>
                <select
                  value={String(tPrefs.transition_speed || 'smooth')}
                  onChange={(e) => updateGroup('teacher_preferences', 'transition_speed', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="smooth">Smooth (300ms)</option>
                  <option value="instant">Instant Switch</option>
                  <option value="minimal">Minimal Motion</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">
                  Voice Command Sensitivity ({Number(tPrefs.voice_command_sensitivity || 0.72).toFixed(2)})
                </label>
                <input
                  type="range"
                  min={0.45}
                  max={0.95}
                  step={0.05}
                  value={Number(tPrefs.voice_command_sensitivity || 0.72)}
                  onChange={(e) =>
                    updateGroup('teacher_preferences', 'voice_command_sensitivity', Number(e.target.value))
                  }
                  className="mt-2 w-full accent-brand-roseGold"
                />
              </div>
              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2 text-xs font-medium text-ink-primary">
                  <input
                    type="checkbox"
                    checked={Boolean(tPrefs.auto_zoom_enabled ?? true)}
                    onChange={(e) => updateGroup('teacher_preferences', 'auto_zoom_enabled', e.target.checked)}
                    className="accent-brand-roseGold h-4 w-4"
                  />
                  Enable automatic zoom/focus transitions
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-ink-primary">
                  <input
                    type="checkbox"
                    checked={Boolean(tPrefs.auto_confirm_concept_completion ?? false)}
                    onChange={(e) =>
                      updateGroup('teacher_preferences', 'auto_confirm_concept_completion', e.target.checked)
                    }
                    className="accent-brand-roseGold h-4 w-4"
                  />
                  Auto-confirm concept completion at high confidence
                </label>
              </div>
            </div>
          </div>
        )}
        {section === 'general' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">General Preferences</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Default Teacher Name</label>
                <input
                  value={String(gen.default_teacher_name || '')}
                  onChange={(e) => updateGroup('general', 'default_teacher_name', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Default Language</label>
                <select
                  value={String(gen.default_language || 'en')}
                  onChange={(e) => updateGroup('general', 'default_language', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                  <option value="ta">Tamil</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Date Format</label>
                <select
                  value={String(gen.date_format || 'YYYY-MM-DD')}
                  onChange={(e) => updateGroup('general', 'date_format', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Auto-Save Interval (sec)</label>
                <input
                  type="number"
                  min={5}
                  value={Number(gen.auto_save_interval_sec || 15)}
                  onChange={(e) => updateGroup('general', 'auto_save_interval_sec', Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>
        )}

        {section === 'institution' && (
          <div className="space-y-5">
            <h3 className="font-display text-lg font-bold text-ink-primary">Institution Profile &amp; ERP Integration</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Institution Name</label>
                <input
                  value={String(gen.institution_name || '')}
                  onChange={(e) => updateGroup('general', 'institution_name', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Default Department</label>
                <input
                  value={String(gen.department || '')}
                  onChange={(e) => updateGroup('general', 'department', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="border-t border-brand-teaRose/50 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-ink-primary">
                  Modular Institutional ERP / Webhook Bridge
                </h4>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={Boolean(erp.enabled)}
                    onChange={(e) => updateGroup('erp', 'enabled', e.target.checked)}
                    className="accent-brand-roseGold"
                  />
                  Enable ERP Submission
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-ink-secondary">ERP Endpoint URL</label>
                  <input
                    value={String(erp.endpoint_url || '')}
                    onChange={(e) => updateGroup('erp', 'endpoint_url', e.target.value)}
                    placeholder="https://erp.university.edu/api/lecture-reports"
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-ink-secondary">
                    Bearer Token {erp.has_token ? `(Saved: ${String(erp.token_masked)})` : ''}
                  </label>
                  <input
                    type="password"
                    value={erpTokenInput}
                    onChange={(e) => setErpTokenInput(e.target.value)}
                    placeholder="Enter new token to update"
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <SecondaryButton
                onClick={async () => {
                  const res = await api.testErp(String(erp.endpoint_url || ''), erpTokenInput);
                  notify(
                    res.reachable ? 'success' : 'error',
                    res.reachable ? 'ERP Endpoint Reachable' : 'ERP Unreachable',
                    res.detail || `HTTP ${res.status_code ?? 'N/A'}`,
                  );
                }}
                className="text-xs"
              >
                Test ERP Connection
              </SecondaryButton>
            </div>
          </div>
        )}

        {section === 'audio' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Audio &amp; Chunk Processing</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Default Microphone</label>
                <select
                  value={String(aud.selected_device_id || 'default')}
                  onChange={(e) => updateGroup('audio', 'selected_device_id', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">
                  Voice Confidence Threshold ({Number(aud.voice_confidence_threshold || 0.62)})
                </label>
                <input
                  type="range"
                  min={0.35}
                  max={0.9}
                  step={0.02}
                  value={Number(aud.voice_confidence_threshold || 0.62)}
                  onChange={(e) => updateGroup('audio', 'voice_confidence_threshold', Number(e.target.value))}
                  className="mt-3 w-full accent-brand-roseGold"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(aud.noise_suppression_enabled)}
                onChange={(e) => updateGroup('audio', 'noise_suppression_enabled', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Enable Classroom Noise Suppression &amp; High-Pass Filter
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(aud.teacher_voice_filtering)}
                onChange={(e) => updateGroup('audio', 'teacher_voice_filtering', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Prioritize Verified Teacher Voice
            </label>
          </div>
        )}

        {section === 'voice' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Teacher Voice Profiles</h3>
            <div className="rounded-xl border border-brand-teaRose/70 bg-brand-blush/35 p-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={enrollingName}
                  onChange={(e) => setEnrollingName(e.target.value)}
                  placeholder="Teacher full name"
                  className="rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                />
                <SecondaryButton
                  onClick={async () => {
                    if (!voiceConsent || !enrollingName.trim()) {
                      notify('error', 'Name & Consent Required', 'Enter name and confirm consent.');
                      return;
                    }
                    const wav = await recorder.recordOneShot(3500);
                    await api.enrollVoiceProfile(enrollingName.trim(), true, wav);
                    setEnrollingName('');
                    await load();
                    notify('success', 'Voice Enrolled', 'Local teacher voiceprint saved.');
                  }}
                >
                  Record 3.5s Voice Sample
                </SecondaryButton>
              </div>
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={voiceConsent}
                  onChange={(e) => setVoiceConsent(e.target.checked)}
                  className="accent-brand-roseGold"
                />
                Explicit teacher consent confirmed for local speaker embedding storage.
              </label>
            </div>

            <div className="space-y-2">
              {profiles.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-teaRose/60 px-4 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-semibold text-ink-primary">{p.teacher_name}</span>
                    <span className="ml-2 text-xs text-ink-muted">
                      {p.embedding_model} · {p.voiced_duration_sec ?? p.sample_duration_sec}s voiced · SNR{' '}
                      {p.enrollment_snr_db ?? '-'} dB · Quality {Math.round((p.quality_score || 0) * 100)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <SecondaryButton
                      type="button"
                      onClick={async () => {
                        if (!voiceConsent) {
                          notify('error', 'Consent Required', 'Check the consent box above before re-enrolling.');
                          return;
                        }
                        const wav = await recorder.recordOneShot(3500);
                        await api.reenrollVoiceProfile(p.id, true, wav, p.teacher_name);
                        await load();
                        notify('success', 'Voice Re-enrolled', `Updated speaker embedding for ${p.teacher_name}`);
                      }}
                      className="text-xs py-1"
                    >
                      Re-enroll
                    </SecondaryButton>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteVoiceProfile(p.id);
                        await load();
                      }}
                      className="text-brand-radicalRed hover:opacity-75"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'ai' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">
              Unified AI Provider Configuration
            </h3>
            <div className="space-y-4">
              {providers.map((p) => (
                <div
                  key={p.provider}
                  className="rounded-2xl border border-brand-teaRose/70 bg-brand-blush/20 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-display font-bold capitalize text-ink-primary">
                        {p.provider}
                      </span>
                      <StatusBadge status={p.last_test_status || 'untested'} />
                      {p.is_default && <StatusBadge status="default" variant="brand" />}
                      {p.is_fallback && <StatusBadge status="fallback" variant="neutral" />}
                    </div>
                    <div className="flex items-center gap-2">
                      <SecondaryButton
                        onClick={async () => {
                          const res = await api.testProvider(p.provider);
                          notify(
                            res.status === 'connected' ? 'success' : 'error',
                            `${p.provider.toUpperCase()} Test`,
                            res.message,
                          );
                          await load();
                        }}
                        className="text-xs py-1"
                      >
                        Test Connection
                      </SecondaryButton>
                      <SecondaryButton
                        onClick={async () => {
                          await api.updateProvider({
                            provider: p.provider,
                            is_default: true,
                            is_fallback: p.is_fallback,
                            base_url: p.base_url,
                            default_model: p.default_model,
                          });
                          await load();
                          notify('success', 'Default Provider Updated', p.provider.toUpperCase());
                        }}
                        className="text-xs py-1"
                      >
                        Set Default
                      </SecondaryButton>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="text-xs text-ink-muted">Server / Base URL</label>
                      <input
                        value={p.base_url}
                        onChange={(e) =>
                          setProviders((prev) =>
                            prev.map((x) =>
                              x.provider === p.provider ? { ...x, base_url: e.target.value } : x,
                            ),
                          )
                        }
                        className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-ink-muted">Default Model</label>
                      <input
                        value={p.default_model}
                        onChange={(e) =>
                          setProviders((prev) =>
                            prev.map((x) =>
                              x.provider === p.provider ? { ...x, default_model: e.target.value } : x,
                            ),
                          )
                        }
                        className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    {p.is_cloud && (
                      <div>
                        <label className="text-xs text-ink-muted">
                          API Key {p.has_api_key ? `(${p.api_key_masked})` : '(Not set)'}
                        </label>
                        <input
                          type="password"
                          value={apiKeys[p.provider] || ''}
                          onChange={(e) =>
                            setApiKeys((prev) => ({ ...prev, [p.provider]: e.target.value }))
                          }
                          placeholder="Paste key to encrypt locally"
                          className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-1.5 text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>{p.last_test_message || 'Not tested yet'}</span>
                    <SecondaryButton
                      onClick={async () => {
                        await api.updateProvider({
                          provider: p.provider,
                          is_default: p.is_default,
                          is_fallback: p.is_fallback,
                          base_url: p.base_url,
                          default_model: p.default_model,
                          api_key: apiKeys[p.provider] !== undefined ? apiKeys[p.provider] : null,
                        });
                        setApiKeys((prev) => {
                          const next = { ...prev };
                          delete next[p.provider];
                          return next;
                        });
                        await load();
                        notify('success', `${p.provider.toUpperCase()} Saved`, 'Encrypted locally.');
                      }}
                      className="text-xs py-1"
                    >
                      Save Provider
                    </SecondaryButton>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'rag' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Hybrid RAG Settings</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Embedding Model</label>
                <input
                  value={String(rag.embedding_model || 'all-MiniLM-L6-v2')}
                  onChange={(e) => updateGroup('rag', 'embedding_model', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Rerank Top-K</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={Number(rag.rerank_top_k || 4)}
                  onChange={(e) => updateGroup('rag', 'rerank_top_k', Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(rag.reranking_enabled)}
                onChange={(e) => updateGroup('rag', 'reranking_enabled', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Enable Cross-Encoder / Phrase Reranking
            </label>
          </div>
        )}

        {section === 'projector' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Projector Display</h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(proj.auto_select_external)}
                onChange={(e) => updateGroup('projector', 'auto_select_external', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Automatically prefer external display for projector board
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(proj.fullscreen_on_open)}
                onChange={(e) => updateGroup('projector', 'fullscreen_on_open', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Launch projector window in fullscreen mode
            </label>
          </div>
        )}

        {section === 'documents' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Academic PDF Generation</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Page Size</label>
                <select
                  value={String(doc.page_size || 'A4')}
                  onChange={(e) => updateGroup('document', 'page_size', e.target.value)}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="A4">A4</option>
                  <option value="Letter">Letter</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Institution Logo Path (optional)</label>
                <input
                  value={String(gen.institution_logo_path || '')}
                  onChange={(e) => updateGroup('general', 'institution_logo_path', e.target.value)}
                  placeholder="/path/to/logo.png"
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>
        )}

        {section === 'storage' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Database &amp; Local Storage</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/30 p-4">
                <div className="text-ink-muted">Database Engine</div>
                <div className="mt-1 font-display text-base font-bold text-ink-primary uppercase">
                  {String(dbInfo.engine || 'sqlite')}
                </div>
              </div>
              <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/30 p-4">
                <div className="text-ink-muted">Storage Used</div>
                <div className="mt-1 font-display text-base font-bold text-ink-primary">
                  {String(storageInfo.used_by_liveclass_mb || 0)} MB
                </div>
              </div>
              <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/30 p-4">
                <div className="text-ink-muted">Disk Available</div>
                <div className="mt-1 font-display text-base font-bold text-ink-primary">
                  {String(storageInfo.disk_free_gb || 0)} GB
                </div>
              </div>
            </div>
            <SecondaryButton
              onClick={async () => {
                const res = await api.createBackup();
                notify('success', 'Backup Created', res.filename);
              }}
            >
              <Database className="h-4 w-4 text-brand-roseGold" />
              Create Local Database Backup
            </SecondaryButton>
          </div>
        )}

        {section === 'privacy' && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Privacy &amp; Security Controls</h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(priv.cloud_ai_warning)}
                onChange={(e) => updateGroup('privacy', 'cloud_ai_warning', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Show clear notice whenever a cloud AI provider (Gemini / Groq) is active
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(aud.store_local_audio)}
                onChange={(e) => updateGroup('audio', 'store_local_audio', e.target.checked)}
                className="accent-brand-roseGold"
              />
              Save raw classroom audio recordings locally (disabled by default for privacy)
            </label>
          </div>
        )}

        {section === 'about' && (
          <div className="space-y-3">
            <h3 className="font-display text-lg font-bold text-ink-primary">About LIVECLASS AI</h3>
            <p className="text-sm text-ink-secondary leading-relaxed">
              LIVECLASS AI is an intelligent, syllabus-aware smart classroom desktop system built
              with Electron, React, TypeScript, FastAPI, PyMuPDF, Hybrid BM25 + Vector RAG,
              Faster-Whisper STT, Mermaid/Graphviz/KaTeX visualizations, and the Intelligent Dynamic
              Layout Engine (IDLE).
            </p>
            <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/35 p-4 text-xs text-ink-secondary space-y-1">
              <div>Version: 1.0.0</div>
              <div>API Key Security: Machine-local Fernet encryption (never stored in frontend code)</div>
            </div>
          </div>
        )}

        {section !== 'ai' && section !== 'voice' && section !== 'about' && (
          <div className="flex justify-end border-t border-brand-teaRose/50 pt-4">
            <PrimaryButton onClick={handleSaveSettings}>
              <Save className="h-4 w-4" />
              Save Settings
            </PrimaryButton>
          </div>
        )}
      </div>
    </div>
  );
};
