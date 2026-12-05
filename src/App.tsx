import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calculator,
  ChevronRight,
  FileText,
  FolderArchive,
  Globe,
  MapPin,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type { Customer, CustomerStatus } from './types/customer';
import {
  deleteCustomer,
  getAllCustomers,
  resolveMediaUrl,
  seedDemoCustomerIfNeeded,
  upsertCustomer,
} from './services/db';
import { exportAllDataAsZip, triggerBackupReplaceDownload } from './services/backup';
import { appendSecurityLog, loadSecurityPrefs } from './services/security';
import {
  filterCustomers,
  formatLoanAmountDisplay,
  getCustomerInitials,
  normalizeCustomerStatus,
  type CustomerStatusFilter,
} from './utils/customerFilter';
import { APP_LANGUAGES, type AppLanguage } from './utils/i18n';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { SecurityGate, SecuritySettingsScreen } from './components/SecurityGate';
import { CubeLogo } from './components/CubeLogo';
import { EmiCalculator } from './components/EmiCalculator';
import { BackupSettings } from './components/BackupSettings';
import { CustomerFormModal } from './components/CustomerFormModal';
import { CustomerProfileView } from './components/CustomerProfileView';
import { ExtraDocsManager } from './components/ExtraDocsManager';
import { PhoneCallButton } from './components/PhoneCallButton';

type ActiveView = 'dashboard' | 'emi' | 'backup' | 'security' | 'extraDocs';

declare global { interface Window { AndroidApp?: { exitApp: () => void } } }

const STATUS_FILTER_OPTIONS: CustomerStatusFilter[] = ['All', 'Pending', 'Approved', 'Reject'];

function AppContent() {
  const { language, setLanguage, t } = useLanguage();
  const [securityPassed, setSecurityPassed] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatusFilter>('All');
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [profileTransition, setProfileTransition] = useState<'enter' | 'back' | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [avatarUrls, setAvatarUrls] = useState<Record<number, string>>({});
  const [exportingZip, setExportingZip] = useState(false);
  const [openCustomerMenuId, setOpenCustomerMenuId] = useState<number | null>(null);
  const [pendingDeleteCustomer, setPendingDeleteCustomer] = useState<Customer | null>(null);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const lastHomeBackRef = useRef(0);

  const lastActivityRef = useRef<number>(Date.now());

  const loadCustomers = useCallback(async () => {
    await seedDemoCustomerIfNeeded();
    const list = await getAllCustomers();
    setCustomers(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  // Resolve customer avatars for list
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      customers
        .filter((c) => Boolean(c.photoUri))
        .map(async (c) => {
          const res = await resolveMediaUrl(c.photoUri);
          return res ? ([c.id, res.url] as const) : null;
        })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<number, string> = {};
      entries.forEach((e) => {
        if (e) map[e[0]] = e[1];
      });
      setAvatarUrls(map);
    });
    return () => {
      cancelled = true;
    };
  }, [customers]);

  // Background lock and inactivity auto-lock matching MainActivity.kt
  useEffect(() => {
    if (!securityPassed) return;

    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActivity);
    window.addEventListener('keydown', markActivity);

    const onVisibility = () => {
      const prefs = loadSecurityPrefs();
      if (!prefs.configured) return;
      if (document.visibilityState === 'hidden') {
        lastActivityRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const elapsed = Date.now() - lastActivityRef.current;
        if (
          prefs.backgroundLock ||
          (prefs.autoLockMinutes > 0 && elapsed >= prefs.autoLockMinutes * 60_000)
        ) {
          setSecurityPassed(false);
          appendSecurityLog('App locked after background');
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const interval = window.setInterval(() => {
      const prefs = loadSecurityPrefs();
      if (
        prefs.configured &&
        prefs.autoLockMinutes > 0 &&
        Date.now() - lastActivityRef.current >= prefs.autoLockMinutes * 60_000
      ) {
        setSecurityPassed(false);
        appendSecurityLog('App auto-locked after inactivity');
      }
    }, 15_000);

    return () => {
      window.removeEventListener('pointerdown', markActivity);
      window.removeEventListener('keydown', markActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [securityPassed]);

  // Device Back navigation: nested screens close first; Home requires two presses and confirmation.
  useEffect(() => {
    const handleAppBack = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (pendingDeleteCustomer) {
        setPendingDeleteCustomer(null);
        return;
      }
      if (showExitConfirm) {
        setShowExitConfirm(false);
        lastHomeBackRef.current = 0;
        return;
      }
      if (showForm) {
        setShowForm(false);
        setEditingCustomer(null);
        return;
      }
      if (selectedId !== null) {
        setProfileTransition('back');
        setSelectedId(null);
        return;
      }
      if (activeView !== 'dashboard') {
        setProfileTransition(null);
        setActiveView('dashboard');
        return;
      }
      const now = Date.now();
      if (now - lastHomeBackRef.current <= 2500) {
        setShowExitConfirm(true);
        lastHomeBackRef.current = 0;
      } else {
        lastHomeBackRef.current = now;
      }
    };
    window.addEventListener('androidback', handleAppBack);
    return () => window.removeEventListener('androidback', handleAppBack);
  }, [pendingDeleteCustomer, showExitConfirm, showForm, selectedId, activeView]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId]
  );

  const filteredCustomers = useMemo(
    () => filterCustomers(customers, search, statusFilter),
    [customers, search, statusFilter]
  );

  const pendingCount = customers.filter((c) => normalizeCustomerStatus(c.status) === 'Pending').length;
  const approvedCount = customers.filter((c) => normalizeCustomerStatus(c.status) === 'Approved').length;
  const rejectedCount = customers.filter((c) => normalizeCustomerStatus(c.status) === 'Reject').length;
  const totalStatus = Math.max(1, pendingCount + approvedCount + rejectedCount);

  const handleSaveCustomer = async (draft: Omit<Customer, 'id'> & { id?: number }) => {
    const saved = await upsertCustomer(draft);
    await loadCustomers();
    if (selectedId !== null) setSelectedId(saved.id);
    setShowForm(false);
    setEditingCustomer(null);
  };

  const handleUpdateCustomer = async (updated: Customer) => {
    await upsertCustomer(updated);
    setCustomers((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleStatusChange = async (customer: Customer, status: CustomerStatus) => {
    const updated = { ...customer, status };
    await handleUpdateCustomer(updated);
  };

  const handleDeleteCustomer = async (id: number) => {
    await deleteCustomer(id);
    setSelectedId(null);
    await loadCustomers();
  };

  const handleExportAllZip = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    try {
      const result = await exportAllDataAsZip();
      await triggerBackupReplaceDownload(result.blob, result.fileName);
    } finally {
      setExportingZip(false);
    }
  };

  const openCustomerProfile = (id: number) => {
    setOpenCustomerMenuId(null);
    setProfileTransition('enter');
    setSelectedId(id);
  };

  const closeCustomerProfile = () => {
    setProfileTransition('back');
    setSelectedId(null);
  };

  const navigateTo = (view: ActiveView) => {
    setSelectedId(null);
    setProfileTransition(null);
    setOpenCustomerMenuId(null);
    setActiveView(view);
  };

  const isSettingsView = activeView === 'backup' || activeView === 'security';

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#0F172A] pb-20 md:pb-10">
      {/* Top Navigation Bar (Clean 3-zone contract) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E4E7EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            <CubeLogo
              alt="CUBE logo"
              roundedClass="rounded-lg"
              className="w-8 h-8 ring-1 ring-[#0F766E]/20 shadow-xs"
            />
            <span className="tracking-wide">CUBE</span>
          </button>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { id: 'dashboard', label: t('nav.customers') },
                { id: 'extraDocs', label: t('nav.extraDocs') },
                { id: 'emi', label: t('nav.emi') },
                { id: 'backup', label: t('nav.backup') },
                { id: 'security', label: t('nav.security') },
              ] as const
            ).map((item) => {
              const active = activeView === item.id && !selectedCustomer;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`py-4 -my-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#0F766E] text-[#0F766E] font-semibold'
                      : 'border-transparent text-[#475467] hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right Action */}
          <div className="flex items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] hover:bg-white transition-colors">
              <Globe className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
              <select
                data-testid="app-language-switcher"
                aria-label={t('nav.language')}
                value={language}
                onChange={(e) => setLanguage(e.target.value as AppLanguage)}
                className="bg-transparent text-xs font-semibold text-[#0F172A] focus:outline-none cursor-pointer"
              >
                {APP_LANGUAGES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={exportingZip}
              onClick={handleExportAllZip}
              title={t('dash.exportZip')}
              aria-label={t('dash.exportZip')}
              className="md:hidden min-h-[40px] min-w-[40px] rounded-xl text-[#475467] hover:text-[#0F766E] hover:bg-[#F2F4F7] flex items-center justify-center disabled:opacity-50 transition-colors"
            >
              <FolderArchive className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingCustomer(null);
                setShowForm(true);
              }}
              className="hidden md:inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {t('nav.addCustomer')}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
        {isSettingsView && !selectedCustomer && (
          <div className="max-w-3xl mx-auto mb-5 space-y-4">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#ECEFF3] w-fit">
              <button
                type="button"
                onClick={() => setActiveView('backup')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeView === 'backup'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#475467] hover:text-[#0F172A]'
                }`}
              >
                <FolderArchive className="w-3.5 h-3.5" />
                {t('settings.backupRestore')}
              </button>
              <button
                type="button"
                onClick={() => setActiveView('security')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeView === 'security'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#475467] hover:text-[#0F172A]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                {t('settings.securityPrivacy')}
              </button>
            </div>

            {/* App Language Selector Card */}
            <div className="bg-white rounded-2xl border border-[#E4E7EC] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-[#0F766E] shrink-0" />
                <div>
                  <p className="text-sm font-bold text-[#0F172A]">{t('settings.appLanguage')}</p>
                  <p className="text-xs text-[#667085]">{t('settings.appLanguageDesc')}</p>
                </div>
              </div>
              <div
                data-testid="settings-language-switcher"
                role="group"
                aria-label={t('settings.appLanguage')}
                className="flex flex-wrap items-center gap-1.5"
              >
                {APP_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-pressed={language === opt.code}
                    onClick={() => setLanguage(opt.code)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      language === opt.code
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-[#F8FAFC] text-[#475467] border-[#E4E7EC] hover:border-[#CBD5E1]'
                    }`}
                  >
                    {opt.nativeLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeView === 'security' ? (
          <div key="view-security" className="animate-view-enter">
            <SecuritySettingsScreen
              onBack={() => navigateTo('dashboard')}
              onLockNow={() => setSecurityPassed(false)}
            />
          </div>
        ) : activeView === 'backup' ? (
          <div key="view-backup" className="animate-view-enter">
            <BackupSettings
              onBack={() => navigateTo('dashboard')}
              onRestored={loadCustomers}
            />
          </div>
        ) : activeView === 'emi' ? (
          <div key="view-emi" className="animate-view-enter">
            <EmiCalculator />
          </div>
        ) : activeView === 'extraDocs' ? (
          <div key="view-extraDocs" className="animate-view-enter">
            <ExtraDocsManager customers={customers} onCustomerUpdate={handleUpdateCustomer} />
          </div>
        ) : selectedCustomer ? (
          <div key={`profile-${selectedCustomer.id}`} className="animate-slide-in-right">
            <CustomerProfileView
              customer={selectedCustomer}
              customers={customers}
              onBack={closeCustomerProfile}
              onEdit={() => {
                setEditingCustomer(selectedCustomer);
                setShowForm(true);
              }}
              onDelete={() => handleDeleteCustomer(selectedCustomer.id)}
              onCustomerUpdate={handleUpdateCustomer}
            />
          </div>
        ) : (
          <div
            key="view-dashboard"
            className={`space-y-6 ${
              profileTransition === 'back' ? 'animate-slide-in-left' : 'animate-view-enter'
            }`}
          >
            {/* Overview + EMI Calculator Row */}
            <div className="grid lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
              <div className="lg:col-span-8 bg-[#0F172A] text-white rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-[0_10px_28px_rgba(15,23,42,0.12)]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white/90">{t('dash.overview')}</p>
                    <p className="text-xs text-slate-400 mt-1">{t('dash.totalCustomers')}</p>
                    <div className="flex items-baseline gap-3 mt-1">
                      <span className="text-4xl font-extrabold font-mono-nums tracking-tight text-white">
                        {customers.length}
                      </span>
                      <span className="text-xs text-slate-400">{t('dash.savedOnDevice')}</span>
                    </div>
                  </div>
                </div>

                {/* 3-Segment Status Progress Bar */}
                <div className="flex w-full h-2 gap-1 rounded-full overflow-hidden bg-slate-800">
                  {pendingCount + approvedCount + rejectedCount === 0 ? (
                    <div className="w-full bg-slate-700 rounded-full" />
                  ) : (
                    <>
                      {pendingCount > 0 && (
                        <div
                          className="bg-[#F59E0B] rounded-full transition-all"
                          style={{ width: `${(pendingCount / totalStatus) * 100}%` }}
                        />
                      )}
                      {approvedCount > 0 && (
                        <div
                          className="bg-[#10B981] rounded-full transition-all"
                          style={{ width: `${(approvedCount / totalStatus) * 100}%` }}
                        />
                      )}
                      {rejectedCount > 0 && (
                        <div
                          className="bg-[#EF4444] rounded-full transition-all"
                          style={{ width: `${(rejectedCount / totalStatus) * 100}%` }}
                        />
                      )}
                    </>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-4 border-t border-white/10 pt-4">
                  <div>
                    <p className="text-xs font-medium text-amber-300">{t('dash.pending')}</p>
                    <p className="text-xl font-bold font-mono-nums text-white mt-0.5">
                      {pendingCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-emerald-300">{t('dash.approved')}</p>
                    <p className="text-xl font-bold font-mono-nums text-white mt-0.5">
                      {approvedCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-rose-300">{t('dash.rejected')}</p>
                    <p className="text-xl font-bold font-mono-nums text-white mt-0.5">
                      {rejectedCount}
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigateTo('emi')}
                className="lg:col-span-4 bg-white hover:bg-[#FAFBFD] rounded-2xl border border-[#E4E7EC] hover:border-[#0F766E]/45 p-5 sm:p-6 text-left flex lg:flex-col items-center lg:items-stretch justify-between gap-4 transition-all active:scale-[0.985] group"
              >
                <div className="flex lg:flex-col items-center lg:items-start gap-3.5 lg:gap-4 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-[#ECFDF5] border border-[#CCFBF1] text-[#0F766E] flex items-center justify-center shrink-0">
                    <Calculator className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[#0F172A]">{t('dash.emiTitle')}</h3>
                    <p className="text-xs text-[#667085] mt-1 leading-relaxed">
                      {t('dash.emiDesc')}
                    </p>
                  </div>
                </div>
                <div className="hidden lg:flex items-center justify-between border-t border-[#F2F4F7] pt-3.5 text-xs font-semibold text-[#0F766E]">
                  <span>{t('dash.openEmi')}</span>
                  <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </div>
                <ChevronRight className="lg:hidden w-5 h-5 text-[#98A2B3] shrink-0" />
              </button>
            </div>

            {/* Customers Directory */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-lg font-bold text-[#0F172A]">{t('nav.customers')}</h2>
                  <span className="text-xs font-mono-nums text-[#667085]">
                    {filteredCustomers.length} / {customers.length}
                  </span>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-72">
                    <Search className="w-4 h-4 text-[#98A2B3] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t('dash.searchPlaceholder')}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-[#E4E7EC] text-sm text-[#0F172A] placeholder:text-[#98A2B3] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={exportingZip}
                    onClick={handleExportAllZip}
                    title={t('dash.exportZip')}
                    className="hidden sm:inline-flex px-3.5 py-2.5 rounded-xl bg-white hover:bg-[#F2F4F7] border border-[#E4E7EC] text-[#344054] text-xs font-semibold items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                  >
                    <FolderArchive className="w-4 h-4 text-[#0F766E]" />
                    {exportingZip ? t('dash.zipping') : t('dash.exportZip')}
                  </button>
                </div>
              </div>

              {/* Interactive Status Filter Controls */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#E4E7EC]">
                {STATUS_FILTER_OPTIONS.map((status) => {
                  const active = statusFilter === status;
                  const count =
                    status === 'All'
                      ? customers.length
                      : status === 'Pending'
                        ? pendingCount
                        : status === 'Approved'
                          ? approvedCount
                          : rejectedCount;
                  const statusLabel =
                    status === 'All'
                      ? t('dash.all')
                      : status === 'Pending'
                        ? t('dash.pending')
                        : status === 'Approved'
                          ? t('dash.approved')
                          : t('dash.reject');
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#0F172A] text-white'
                          : 'text-[#475467] hover:text-[#0F172A] hover:bg-[#ECEFF3]'
                      }`}
                    >
                      {statusLabel}
                      <span className={`ml-1.5 font-mono-nums ${active ? 'text-slate-300' : 'text-[#98A2B3]'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {loading ? (
                <div className="grid md:grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className="h-24 rounded-2xl bg-white border border-[#E4E7EC] animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E4E7EC] py-14 px-6 text-center space-y-2.5">
                  <Users className="w-10 h-10 text-[#98A2B3] mx-auto" />
                  <p className="text-sm font-semibold text-[#344054]">
                    {search || statusFilter !== 'All' ? t('dash.noMatching') : t('dash.noCustomersYet')}
                  </p>
                  <p className="text-xs text-[#667085]">
                    {search || statusFilter !== 'All'
                      ? t('dash.noMatchingHint')
                      : t('dash.noCustomersHint')}
                  </p>
                  {(search || statusFilter !== 'All') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setStatusFilter('All');
                      }}
                      className="mt-1 px-4 py-2 rounded-xl border border-[#E4E7EC] text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      {t('dash.resetFilters')}
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-3">
                  {filteredCustomers.map((c) => {
                    let city = '';
                    let customerId = '';
                    let loanId = '';
                    try {
                      const parsed = JSON.parse(c.applicationDetails || '{}');
                      city = parsed.villageCity || '';
                      customerId = typeof parsed.customerId === 'string' ? parsed.customerId.trim() : '';
                      loanId = typeof parsed.loanId === 'string' ? parsed.loanId.trim() : '';
                    } catch {
                      city = '';
                    }
                    const avatar = avatarUrls[c.id];
                    const normalizedStatus = normalizeCustomerStatus(c.status);
                    const statusStyle =
                      normalizedStatus === 'Approved'
                        ? 'text-[#047857] bg-[#ECFDF5] border-[#A7F3D0]'
                        : normalizedStatus === 'Reject'
                          ? 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]'
                          : 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]';

                    return (
                      <div
                        key={c.id}
                        onClick={() => openCustomerProfile(c.id)}
                        className="bg-white rounded-2xl border border-[#E4E7EC] hover:border-[#0F766E]/45 px-4 py-3.5 flex items-center gap-3.5 cursor-pointer transition-all active:scale-[0.985]"
                      >
                        <div className="w-11 h-11 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 text-xs font-bold tracking-wide">
                          {avatar ? (
                            <img src={avatar} alt={c.name} className="w-full h-full object-cover" />
                          ) : (
                            <span>{getCustomerInitials(c.name)}</span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-bold text-[15px] text-[#0F172A] truncate leading-snug">
                              {c.name}
                            </p>
                            <div className="relative flex items-center gap-1 shrink-0 -mr-1 -mt-0.5" onClick={(e) => e.stopPropagation()}>
                              <PhoneCallButton
                                phone={c.mobile}
                                label={`Call ${c.name}`}
                                size="xs"
                                testId="dashboard-call-link"
                              />
                              <button
                                type="button"
                                aria-label={`Actions for ${c.name}`}
                                onClick={() => setOpenCustomerMenuId((id) => (id === c.id ? null : c.id))}
                                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>
                              {openCustomerMenuId === c.id && (
                                <div className="absolute right-0 top-full z-30 mt-1 w-36 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-xl animate-menu-pop origin-top-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCustomer(c);
                                      setShowForm(true);
                                      setOpenCustomerMenuId(null);
                                    }}
                                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F7F8FA]"
                                  >
                                    <Pencil className="w-3.5 h-3.5" /> {t('dash.edit')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenCustomerMenuId(null);
                                      setPendingDeleteCustomer(c);
                                    }}
                                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" /> {t('dash.delete')}
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 mt-0.5 text-xs min-w-0">
                            <span className="font-bold font-mono-nums text-[#0F766E] whitespace-nowrap">
                              {formatLoanAmountDisplay(c.loanAmount)}
                            </span>
                            <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                            <span className="font-medium text-[#0F766E] truncate">
                              {c.loanType || t('dash.loanTypeNotSet')}
                            </span>
                          </div>

                          {normalizedStatus === 'Approved' && (customerId || loanId) && (
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-[#475467] mt-1">
                              <span>
                                Customer ID:{' '}
                                <span className="font-mono-nums font-semibold text-[#0F172A]">
                                  {customerId || '—'}
                                </span>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                Loan ID:{' '}
                                <span className="font-mono-nums font-semibold text-[#0F172A]">
                                  {loanId || '—'}
                                </span>
                              </span>
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 mt-2">
                            <span className="inline-flex items-center gap-1 min-w-0 text-xs text-[#667085] truncate">
                              <MapPin className="w-3 h-3 shrink-0 text-[#98A2B3]" />
                              {city || t('dash.villageNotSet')}
                            </span>
                            <select
                              value={c.status}
                              onChange={(e) => handleStatusChange(c, e.target.value as CustomerStatus)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Status for ${c.name}`}
                              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold focus:outline-none cursor-pointer shrink-0 ${statusStyle}`}
                            >
                              <option value="Pending">{t('dash.pending')}</option>
                              <option value="Approved">{t('dash.approved')}</option>
                              <option value="Reject">{t('dash.reject')}</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Mobile Floating Add Customer Action */}
      {activeView === 'dashboard' && !selectedCustomer && (
        <button
          type="button"
          onClick={() => {
            setEditingCustomer(null);
            setShowForm(true);
          }}
          aria-label="Add customer"
          title="Add customer"
          className="fixed right-5 bottom-20 md:hidden z-40 w-14 h-14 rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white shadow-[0_8px_24px_rgba(15,118,110,0.35)] flex items-center justify-center transition-transform active:scale-95"
        >
          <Plus className="w-6 h-6" />
        </button>
      )}

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E4E7EC] pb-safe"
      >
        <div className="grid grid-cols-4 h-16 items-center">
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
              activeView === 'dashboard' ? 'text-[#0F766E]' : 'text-[#667085]'
            }`}
          >
            <Users className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight truncate max-w-full px-1">
              {t('nav.customers')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('extraDocs')}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
              activeView === 'extraDocs' ? 'text-[#0F766E]' : 'text-[#667085]'
            }`}
          >
            <FileText className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight truncate max-w-full px-1">
              {t('nav.extraDocs')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('emi')}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
              activeView === 'emi' ? 'text-[#0F766E]' : 'text-[#667085]'
            }`}
          >
            <Calculator className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight truncate max-w-full px-1">
              {t('nav.emi')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo(isSettingsView ? activeView : 'backup')}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
              isSettingsView ? 'text-[#0F766E]' : 'text-[#667085]'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="text-[11px] font-semibold tracking-tight truncate max-w-full px-1">
              {t('nav.settings')}
            </span>
          </button>
        </div>
      </nav>

      {/* Add / Edit Customer Form Modal */}
      {showForm && (
        <CustomerFormModal
          initial={editingCustomer}
          onDismiss={() => {
            setShowForm(false);
            setEditingCustomer(null);
          }}
          onSave={handleSaveCustomer}
        />
      )}

      {showExitConfirm && (
        <div className="fixed inset-0 z-[120] bg-black/55 flex items-center justify-center p-5 animate-modal-backdrop">
          <div className="w-full max-w-xs rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-2xl animate-modal-pop">
            <h3 className="text-base font-bold text-[#0F172A]">{t('dash.exitTitle')}</h3>
            <p className="mt-2 text-sm text-[#667085]">{t('dash.exitDesc')}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="rounded-xl border border-[#E4E7EC] px-4 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
              >
                {t('dash.cancel')}
              </button>
              <button
                type="button"
                onClick={() => window.AndroidApp?.exitApp()}
                className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2 text-xs font-bold text-white"
              >
                {t('dash.ok')}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteCustomer && (
        <div className="fixed inset-0 z-[120] bg-black/55 flex items-center justify-center p-5 animate-modal-backdrop">
          <div className="w-full max-w-xs rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-2xl animate-modal-pop">
            <h3 className="text-base font-bold text-[#0F172A]">{t('dash.deleteCustomerTitle')}</h3>
            <p className="mt-2 text-sm text-[#667085]">
              {t('dash.delete')}{' '}
              <span className="font-semibold text-[#0F172A]">{pendingDeleteCustomer.name}</span>?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteCustomer(null)}
                className="rounded-xl border border-[#E4E7EC] px-4 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
              >
                {t('dash.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = pendingDeleteCustomer;
                  setPendingDeleteCustomer(null);
                  await handleDeleteCustomer(target.id);
                }}
                className="rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] px-4 py-2 text-xs font-bold text-white"
              >
                {t('dash.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Security Gate Overlay (keeps workspace state mounted beneath lock screen) */}
      {!securityPassed && <SecurityGate onUnlocked={() => setSecurityPassed(true)} />}
    </div>
  );
}

export function App() {
  return (
    <LanguageProvider>
      <AppContent />
    </LanguageProvider>
  );
}

export default App;
