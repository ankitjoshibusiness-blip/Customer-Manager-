import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Customer, CustomerStatus } from '../types/customer';
import type { CustomerStatusFilter } from '../utils/customerFilter';
import {
  computeMonthlyOverview,
  formatCompactInr,
  formatExactInr,
  formatMonthLabel,
  shiftMonth,
} from '../utils/monthlyOverview';
import { useLanguage } from '../contexts/LanguageContext';

interface CustomerOverviewCardProps {
  customers: Customer[];
  activeStatusFilter: CustomerStatusFilter;
  onSelectStatusFilter: (status: CustomerStatusFilter) => void;
}

export const CustomerOverviewCard: React.FC<CustomerOverviewCardProps> = ({
  customers,
  activeStatusFilter,
  onSelectStatusFilter,
}) => {
  const { t, language } = useLanguage();
  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const [selectedPeriod, setSelectedPeriod] = useState<{ year: number; monthIndex: number }>({
    year: currentYear,
    monthIndex: currentMonth,
  });

  const isCurrentMonth =
    selectedPeriod.year === currentYear && selectedPeriod.monthIndex === currentMonth;

  const metrics = useMemo(
    () => computeMonthlyOverview(customers, selectedPeriod.year, selectedPeriod.monthIndex),
    [customers, selectedPeriod.year, selectedPeriod.monthIndex]
  );

  const locale =
    language === 'gu'
      ? 'gu-IN'
      : language === 'hi'
      ? 'hi-IN'
      : language === 'mr'
      ? 'mr-IN'
      : 'en-IN';

  const monthLabel = useMemo(
    () => formatMonthLabel(selectedPeriod.year, selectedPeriod.monthIndex, locale),
    [selectedPeriod.year, selectedPeriod.monthIndex, locale]
  );

  const handleToggleFilter = (status: CustomerStatus) => {
    onSelectStatusFilter(activeStatusFilter === status ? 'All' : status);
  };

  const fileUnit = (count: number) => (count === 1 ? t('dash.file') : t('dash.files'));

  return (
    <section
      data-testid="customer-overview-card"
      aria-label={t('dash.overview')}
      className="bg-white rounded-2xl border border-[#E4E7EC] overflow-hidden shadow-[0_10px_28px_-8px_rgba(15,23,42,0.1),0_2px_8px_-2px_rgba(15,23,42,0.05)]"
    >
      <div className="p-4 sm:p-5 space-y-3">
        {/* Top Row: Compact Header + Interactive Month Switcher */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-bold tracking-tight text-[#0F766E] truncate">
              {t('dash.overview')}
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1] text-xs">
              ·
            </span>
            <span className="text-xs text-[#667085] font-mono-nums whitespace-nowrap">
              {metrics.overallCustomerCount} {t('dash.totalShort')}
            </span>
          </div>

          <div
            data-testid="overview-month-switcher"
            className="inline-flex items-center rounded-lg bg-[#F8FAFC] border border-[#E4E7EC] shrink-0"
          >
            <button
              type="button"
              aria-label="Previous month"
              onClick={() =>
                setSelectedPeriod((prev) => shiftMonth(prev.year, prev.monthIndex, -1))
              }
              className="w-7 h-7 flex items-center justify-center text-[#475467] hover:text-[#0F172A] hover:bg-[#EEF2F6] rounded-l-lg transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span
              data-testid="overview-month-label"
              className="px-2 text-[11px] font-semibold font-mono-nums text-[#0F172A] whitespace-nowrap select-none"
            >
              {monthLabel}
            </span>
            <button
              type="button"
              aria-label="Next month"
              disabled={isCurrentMonth}
              onClick={() =>
                setSelectedPeriod((prev) => shiftMonth(prev.year, prev.monthIndex, 1))
              }
              className="w-7 h-7 flex items-center justify-center text-[#475467] hover:text-[#0F172A] hover:bg-[#EEF2F6] rounded-r-lg transition-colors disabled:opacity-35 disabled:pointer-events-none"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Hero Row: Monthly Total Rupee Volume + File Count */}
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span
              data-testid="overview-monthly-total"
              className="text-2xl sm:text-[28px] font-bold font-mono-nums tracking-tight text-[#0F172A] leading-none truncate"
            >
              {formatExactInr(metrics.totalAmount)}
            </span>
            <span className="text-xs text-[#667085] font-mono-nums whitespace-nowrap">
              {metrics.totalFiles} {fileUnit(metrics.totalFiles)}
            </span>
          </div>
          {metrics.totalAmount > 0 && (
            <span className="text-[11px] font-semibold font-mono-nums text-[#047857] whitespace-nowrap shrink-0">
              {Math.round(metrics.disbursedPct)}% {t('dash.disbursed').toLowerCase()}
            </span>
          )}
        </div>

        {/* Slim 3-Segment Volume Distribution Bar */}
        <div className="flex w-full h-1.5 gap-0.5 rounded-full overflow-hidden bg-[#ECEFF3]">
          {metrics.totalFiles === 0 ? (
            <div className="w-full bg-[#E4E7EC] rounded-full" />
          ) : (
            <>
              {metrics.disbursedPct > 0 && (
                <div
                  className="bg-[#10B981] rounded-full transition-all duration-200"
                  style={{ width: `${metrics.disbursedPct}%` }}
                />
              )}
              {metrics.pendingPct > 0 && (
                <div
                  className="bg-[#F59E0B] rounded-full transition-all duration-200"
                  style={{ width: `${metrics.pendingPct}%` }}
                />
              )}
              {metrics.rejectedPct > 0 && (
                <div
                  className="bg-[#EF4444] rounded-full transition-all duration-200"
                  style={{ width: `${metrics.rejectedPct}%` }}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Hairline-Divided 3-Column Financial Summary Strip (Matches Customer Profile) */}
      <div className="grid grid-cols-3 divide-x divide-[#E4E7EC] border-t border-[#E4E7EC] bg-[#FAFBFC]">
        <button
          type="button"
          data-testid="overview-stat-disbursed"
          title={formatExactInr(metrics.disbursedAmount)}
          aria-pressed={activeStatusFilter === 'Approved'}
          onClick={() => handleToggleFilter('Approved')}
          className={`px-3 sm:px-4 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F766E] ${
            activeStatusFilter === 'Approved' ? 'bg-[#ECFDF5]' : 'hover:bg-[#F2F4F7]'
          }`}
        >
          <p className="text-[11px] font-semibold text-[#047857] truncate">
            {t('dash.disbursed')}
          </p>
          <p className="text-[16px] sm:text-lg font-bold font-mono-nums text-[#0F172A] tracking-tight leading-snug truncate">
            {formatCompactInr(metrics.disbursedAmount)}
          </p>
          <p className="text-[11px] font-mono-nums text-[#667085]">
            {metrics.disbursedCount} {fileUnit(metrics.disbursedCount)}
          </p>
        </button>

        <button
          type="button"
          data-testid="overview-stat-pending"
          title={formatExactInr(metrics.pendingAmount)}
          aria-pressed={activeStatusFilter === 'Pending'}
          onClick={() => handleToggleFilter('Pending')}
          className={`px-3 sm:px-4 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F766E] ${
            activeStatusFilter === 'Pending' ? 'bg-[#FFFBEB]' : 'hover:bg-[#F2F4F7]'
          }`}
        >
          <p className="text-[11px] font-semibold text-[#B45309] truncate">
            {t('dash.pending')}
          </p>
          <p className="text-[16px] sm:text-lg font-bold font-mono-nums text-[#0F172A] tracking-tight leading-snug truncate">
            {formatCompactInr(metrics.pendingAmount)}
          </p>
          <p className="text-[11px] font-mono-nums text-[#667085]">
            {metrics.pendingCount} {fileUnit(metrics.pendingCount)}
          </p>
        </button>

        <button
          type="button"
          data-testid="overview-stat-rejected"
          title={formatExactInr(metrics.rejectedAmount)}
          aria-pressed={activeStatusFilter === 'Reject'}
          onClick={() => handleToggleFilter('Reject')}
          className={`px-3 sm:px-4 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F766E] ${
            activeStatusFilter === 'Reject' ? 'bg-[#FEF2F2]' : 'hover:bg-[#F2F4F7]'
          }`}
        >
          <p className="text-[11px] font-semibold text-[#B91C1C] truncate">
            {t('dash.rejected')}
          </p>
          <p className="text-[16px] sm:text-lg font-bold font-mono-nums text-[#0F172A] tracking-tight leading-snug truncate">
            {formatCompactInr(metrics.rejectedAmount)}
          </p>
          <p className="text-[11px] font-mono-nums text-[#667085]">
            {metrics.rejectedCount} {fileUnit(metrics.rejectedCount)}
          </p>
        </button>
      </div>
    </section>
  );
};
