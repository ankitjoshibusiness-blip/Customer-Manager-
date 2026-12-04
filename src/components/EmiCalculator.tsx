import React, { useMemo, useState } from 'react';
import { Calculator, History, PiggyBank, TrendingUp, Wallet } from 'lucide-react';

interface EmiHistoryItem {
  id: number;
  principal: number;
  rate: number;
  years: number;
  months: number;
  emi: number;
  interest: number;
  total: number;
  createdAt: number;
}

export const EmiCalculator: React.FC = () => {
  const [loanText, setLoanText] = useState('1200000');
  const [rateText, setRateText] = useState('8.5');
  const [tenureText, setTenureText] = useState('5');
  const [tenureUnit, setTenureUnit] = useState<'years' | 'months'>('years');
  const [selectedTab, setSelectedTab] = useState<0 | 1 | 2>(0);
  const [gujarati, setGujarati] = useState(false);
  const [savedHistory, setSavedHistory] = useState<EmiHistoryItem[]>([]);
  const [showPayoutChart, setShowPayoutChart] = useState(false);

  const t = (en: string, gu: string) => (gujarati ? gu : en);

  const principal = Math.max(0, parseFloat(loanText) || 0);
  const rate = Math.min(100, Math.max(0, parseFloat(rateText) || 0));
  const tenureValue = Math.max(1, parseInt(tenureText, 10) || 1);
  const months = Math.min(480, Math.max(1, tenureValue * (tenureUnit === 'years' ? 12 : 1)));
  const years = months / 12;
  const monthlyRate = rate / 1200;

  const emi = useMemo(() => {
    if (principal <= 0) return 0;
    if (monthlyRate === 0) return principal / months;
    const factor = Math.pow(1 + monthlyRate, months);
    if (!Number.isFinite(factor) || factor <= 1) return principal * monthlyRate;
    return (principal * monthlyRate * factor) / (factor - 1);
  }, [principal, monthlyRate, months]);

  const total = emi * months;
  const interest = Math.max(0, total - principal);
  const principalRatio = total > 0 ? Math.max(0.01, Math.min(1, principal / total)) : 1;

  // Build a year-by-year amortization chart for the complete loan tenure.
  const payoutChart = useMemo(() => {
    const yearly: { year: number; principal: number; interest: number }[] = [];
    let balance = principal;
    for (let month = 1; month <= months && balance > 0.005; month += 1) {
      const monthInterest = balance * monthlyRate;
      const monthPrincipal = Math.min(balance, Math.max(0, emi - monthInterest));
      const yearIndex = Math.ceil(month / 12);
      if (!yearly[yearIndex - 1]) {
        yearly[yearIndex - 1] = { year: yearIndex, principal: 0, interest: 0 };
      }
      yearly[yearIndex - 1].principal += monthPrincipal;
      yearly[yearIndex - 1].interest += monthInterest;
      balance = Math.max(0, balance - monthPrincipal);
    }
    return yearly;
  }, [principal, monthlyRate, emi, months]);
  const maxYearlyPayout = Math.max(1, ...payoutChart.map((item) => item.principal + item.interest));
  const monthlySchedule = useMemo(() => {
    let balance = principal;
    return Array.from({ length: months }, (_, index) => {
      const openingBalance = balance;
      const monthInterest = openingBalance * monthlyRate;
      const monthPrincipal = Math.min(openingBalance, Math.max(0, emi - monthInterest));
      balance = Math.max(0, openingBalance - monthPrincipal);
      const payment = monthPrincipal + monthInterest;
      return {
        month: index + 1,
        emi: payment,
        principal: monthPrincipal,
        interest: monthInterest,
        balance,
      };
    });
  }, [principal, monthlyRate, emi, months]);


  const formatMoney = (value: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(Math.round(value));

  const saveSnapshot = () => {
    setSavedHistory((prev) => [
      {
        id: Date.now(),
        principal,
        rate,
        years,
        months,
        emi,
        interest,
        total,
        createdAt: Date.now(),
      },
      ...prev.slice(0, 9),
    ]);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0F766E] flex items-center justify-center text-white">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">EmiCal</h2>
            <p className="text-[11px] tracking-wider font-semibold text-[#667085] uppercase">
              {t('SMART MONEY. CLEAR PLANS.', 'સ્માર્ટ નાણાં. સ્પષ્ટ આયોજન.')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Sub-navigation tabs */}
          <div className="flex items-center gap-1 p-1 bg-[#ECEFF3] rounded-xl">
            <button
              type="button"
              onClick={() => setSelectedTab(0)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectedTab === 0 ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#667085] hover:text-[#0F172A]'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              {t('Calculator', 'કેલ્ક્યુલેટર')}
            </button>
            <button
              type="button"
              onClick={() => setSelectedTab(1)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectedTab === 1 ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#667085] hover:text-[#0F172A]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              {t('History', 'હિસ્ટરી')}
            </button>
            <button
              type="button"
              onClick={() => setSelectedTab(2)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectedTab === 2 ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#667085] hover:text-[#0F172A]'
              }`}
            >
              <PiggyBank className="w-3.5 h-3.5" />
              {t('Plan', 'પ્લાન')}
            </button>
          </div>

          {/* Language Switch EN / ગુજ */}
          <div className="flex items-center p-1 bg-white border border-[#E4E7EC] rounded-xl">
            <button
              type="button"
              onClick={() => setGujarati(false)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                !gujarati ? 'bg-[#0F172A] text-white' : 'text-[#667085] hover:text-[#0F172A]'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setGujarati(true)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                gujarati ? 'bg-[#0F172A] text-white' : 'text-[#667085] hover:text-[#0F172A]'
              }`}
            >
              ગુજ
            </button>
          </div>
        </div>
      </div>

      {selectedTab === 0 && (
        <div className="space-y-5">
          <div>
            <h3 className="text-xl font-bold tracking-tight text-[#0F172A]">
              {t('Your loan, simplified.', 'તમારી લોન હવે સરળ.')}
            </h3>
            <p className="text-sm text-[#667085] mt-0.5">
              {t('Plan your next big move with confidence.', 'આત્મવિશ્વાસ સાથે નાણાકીય આયોજન કરો.')}
            </p>
          </div>

          <div className="grid lg:grid-cols-12 gap-5 items-start">
            {/* Left column: Summary Card + Breakdown */}
            <div className="lg:col-span-6 space-y-4">
              <div className="rounded-2xl bg-[#0F172A] border border-[#1E293B] text-white p-6 space-y-4">
                <div className="flex items-center gap-2 text-[#94A3B8] text-xs font-bold tracking-wider uppercase">
                  <Wallet className="w-4 h-4 text-[#34D399]" />
                  <span>{t('YOUR MONTHLY EMI', 'તમારી માસિક EMI')}</span>
                </div>
                <p className="text-4xl font-extrabold font-mono-nums tracking-tight text-white">
                  {formatMoney(emi)}
                </p>
                <div className="border-t border-white/15 pt-4 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#94A3B8]">{t('Total interest', 'કુલ વ્યાજ')}</p>
                    <p className="text-base font-bold font-mono-nums text-white mt-0.5">{formatMoney(interest)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-[#94A3B8]">{t('Total payment', 'કુલ ચુકવણી')}</p>
                    <p className="text-base font-bold font-mono-nums text-[#34D399] mt-0.5">{formatMoney(total)}</p>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#0F172A] font-bold text-base">
                    <TrendingUp className="w-4 h-4 text-[#0F766E]" />
                    <span>{t('Payment breakdown', 'ચુકવણીની વિગત')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPayoutChart((visible) => !visible)}
                    aria-expanded={showPayoutChart}
                    className="px-3 py-2 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F766E] text-xs font-bold hover:bg-[#D1FAE5] transition-colors"
                  >
                    {showPayoutChart
                      ? t('Hide full payout chart', 'પૂર્ણ ચુકવણીનો ચાર્ટ બંધ કરો')
                      : t('View full payout chart', 'પૂર્ણ ચુકવણીનો ચાર્ટ જુઓ')}
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs font-semibold text-[#475467]">
                  <span className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" />
                    {t('Principal', 'મૂડી રકમ')}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#94A3B8]" />
                    {t('Interest', 'વ્યાજ')}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-[#CBD5E1] overflow-hidden">
                  <div
                    className="h-full bg-[#0F766E] rounded-full transition-all duration-200"
                    style={{ width: `${Math.round(principalRatio * 100)}%` }}
                  />
                </div>
                <div className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[#475467] font-medium">
                      {t('Loan principal', 'લોનની મૂડી')}
                    </span>
                    <span className="font-bold font-mono-nums text-[#0F766E]">
                      {formatMoney(principal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475467] font-medium">
                      {t('Total interest', 'કુલ વ્યાજ')}
                    </span>
                    <span className="font-bold font-mono-nums text-[#475467]">
                      {formatMoney(interest)}
                    </span>
                  </div>
                  <div className="border-t border-[#E4E7EC] pt-2.5 flex items-center justify-between">
                    <span className="text-[#0F172A] font-bold">
                      {t('Total payable', 'કુલ ચૂકવવાપાત્ર')}
                    </span>
                    <span className="font-extrabold font-mono-nums text-[#0F172A]">
                      {formatMoney(total)}
                    </span>
                  </div>
                </div>
              </div>

              {showPayoutChart && (
                <div className="bg-white rounded-2xl border border-[#BFE8DD] p-5 space-y-4 animate-in fade-in duration-200">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="text-base font-bold text-[#0F172A]">
                        {t('Full loan payout chart', 'સંપૂર્ણ લોન ચુકવણી ચાર્ટ')}
                      </h4>
                      <p className="text-xs text-[#667085] mt-1">
                        {t('Year-wise principal and interest paid across the complete tenure.', 'સંપૂર્ણ સમયગાળા દરમિયાન દર વર્ષે ચૂકવેલી મૂડી અને વ્યાજની વિગત.')}
                      </p>
                    </div>
                    <span className="text-xs font-bold text-[#0F766E] bg-[#F0FDFA] rounded-lg px-2.5 py-1.5">
                      {Math.ceil(months / 12)} {t('years', 'વર્ષ')}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-semibold text-[#475467]">
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#0F766E]" />
                      {t('Principal paid', 'ચૂકવેલી મૂડી')}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
                      {t('Interest paid', 'ચૂકવેલું વ્યાજ')}
                    </span>
                  </div>

                  <div className="w-full min-w-0 overflow-hidden pb-1" role="img" aria-label={t('Year by year loan payout chart showing principal and interest portions', 'દર વર્ષે મૂડી અને વ્યાજની ચુકવણી દર્શાવતો ચાર્ટ')}>
                    <svg
                      width="100%"
                      height="190"
                      viewBox="0 0 360 190"
                      preserveAspectRatio="none"
                      className="block w-full h-auto"
                    >
                      {[0, 1, 2, 3].map((tick) => {
                        const y = 150 - (tick / 3) * 112;
                        return (
                          <g key={tick}>
                            <line x1="42" y1={y} x2="354" y2={y} stroke="#E2E8F0" strokeDasharray="3 4" />
                            <text x="36" y={y + 3} textAnchor="end" fontSize="8" fill="#64748B">
                              {formatMoney((maxYearlyPayout * tick) / 3)}
                            </text>
                          </g>
                        );
                      })}
                      {payoutChart.map((item, index) => {
                        const slotWidth = 300 / Math.max(1, payoutChart.length);
                        const barWidth = Math.max(2, Math.min(20, slotWidth * 0.62));
                        const x = 48 + index * slotWidth + (slotWidth - barWidth) / 2;
                        const scale = 112 / maxYearlyPayout;
                        const principalHeight = item.principal * scale;
                        const interestHeight = item.interest * scale;
                        const baseY = 150;
                        return (
                          <g key={item.year}>
                            <rect x={x} y={baseY - principalHeight} width={barWidth} height={principalHeight} rx="2" fill="#0F766E" />
                            <rect x={x} y={baseY - principalHeight - interestHeight} width={barWidth} height={interestHeight} rx="2" fill="#F59E0B" />
                            <text x={x + barWidth / 2} y="166" textAnchor="middle" fontSize={payoutChart.length > 18 ? "6" : "9"} fill="#475569">{item.year}</text>
                          </g>
                        );
                      })}
                      <text x="42" y="184" fontSize="8" fill="#94A3B8">{t('Year', 'વર્ષ')}</text>
                    </svg>
                  </div>

                  <div className="space-y-3 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="text-sm font-bold text-[#0F172A]">
                        {t('Monthly EMI payment schedule', 'દર મહિનાની EMI ચુકવણી ટેબલ')}
                      </h5>
                      <span className="text-[11px] text-[#667085]">
                        {months} {t('monthly payments', 'માસિક હપ્તા')}
                      </span>
                    </div>
                    <div className="max-h-80 min-w-0 overflow-y-auto overflow-x-hidden rounded-xl border border-[#E4E7EC]">
                      <table className="w-full table-fixed text-[10px] sm:text-xs text-right">
                        <thead className="sticky top-0 bg-[#F8FAFC] text-[#475467] z-10">
                          <tr>
                            <th className="w-[12%] px-1 py-2 text-left font-bold">{t('Month', 'મહિનો')}</th>
                            <th className="w-[22%] px-1 py-2 font-bold">{t('EMI', 'EMI')}</th>
                            <th className="w-[22%] px-1 py-2 font-bold">{t('Principal', 'મૂડી')}</th>
                            <th className="w-[22%] px-1 py-2 font-bold">{t('Interest', 'વ્યાજ')}</th>
                            <th className="w-[22%] px-1 py-2 font-bold">{t('Balance', 'બાકી')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF2F6]">
                          {monthlySchedule.map((item) => (
                            <tr key={item.month} className="text-[#344054]">
                              <td className="px-1 py-2 text-left font-semibold">{item.month}</td>
                              <td className="px-1 py-2 font-bold text-[#0F172A] break-words">{formatMoney(item.emi)}</td>
                              <td className="px-1 py-2 text-[#0F766E] break-words">{formatMoney(item.principal)}</td>
                              <td className="px-1 py-2 text-[#B45309] break-words">{formatMoney(item.interest)}</td>
                              <td className="px-1 py-2 break-words">{formatMoney(item.balance)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[11px] text-[#667085]">
                      {t('Scroll the table to view every month. Amounts are rounded to the nearest rupee.', 'દરેક મહિનાની વિગતો જોવા ટેબલ સ્ક્રોલ કરો. રકમ નજીકના રૂપિયા સુધી ગોળ કરેલી છે.')}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#F0FDFA] p-3">
                      <p className="text-[11px] text-[#64748B]">{t('Total principal', 'કુલ મૂડી')}</p>
                      <p className="text-sm font-extrabold text-[#0F766E] mt-1">{formatMoney(principal)}</p>
                    </div>
                    <div className="rounded-xl bg-[#FFFBEB] p-3">
                      <p className="text-[11px] text-[#64748B]">{t('Total interest', 'કુલ વ્યાજ')}</p>
                      <p className="text-sm font-extrabold text-[#B45309] mt-1">{formatMoney(interest)}</p>
                    </div>
                    <div className="col-span-2 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3 flex items-center justify-between gap-3">
                      <p className="text-xs font-semibold text-[#475467]">{t('Full payout amount', 'કુલ ચૂકવવાપાત્ર રકમ')}</p>
                      <p className="text-base font-extrabold text-[#0F172A]">{formatMoney(total)}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right column: Inputs */}
            <div className="lg:col-span-6 bg-white rounded-2xl border border-[#E4E7EC] p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h4 className="text-base font-bold text-[#0F172A]">
                  {t('Loan details', 'લોનની વિગતો')}
                </h4>
                <button
                  type="button"
                  onClick={saveSnapshot}
                  className="text-xs font-bold text-[#0F766E] hover:text-[#115E59] hover:underline"
                >
                  {t('SAVE TO HISTORY', 'હિસ્ટરીમાં સાચવો')}
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475467] mb-1.5">
                  {t('Loan amount', 'લોનની રકમ')}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={loanText}
                    onChange={(e) => setLoanText(e.target.value.replace(/\D/g, '').slice(0, 15))}
                    placeholder={t('e.g. 1200000', 'દા.ત. 1200000')}
                    className="w-full pr-12 pl-4 py-3 rounded-xl bg-[#F8FAFC] border border-[#D0D5DD] font-bold font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 font-bold text-[#0F766E]">
                    ₹
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475467] mb-1.5">
                  {t('Interest rate (per year)', 'વાર્ષિક વ્યાજ દર')}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={rateText}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^\d*\.?\d*$/.test(val) && val.length <= 10) setRateText(val);
                    }}
                    placeholder={t('e.g. 8.5', 'દા.ત. 8.5')}
                    className="w-full pr-12 pl-4 py-3 rounded-xl bg-[#F8FAFC] border border-[#D0D5DD] font-bold font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 font-bold text-[#0F766E]">
                    %
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-semibold text-[#475467]">{t('Loan tenure', 'લોનનો સમયગાળો')}</label>
                  <div className="inline-flex rounded-xl bg-[#EEF2F6] p-1" role="group" aria-label="Tenure unit">
                    <button
                      type="button"
                      onClick={() => {
                        const currentMonths = Math.min(
                          480,
                          Math.max(1, parseInt(tenureText, 10) || 1) * (tenureUnit === 'years' ? 12 : 1)
                        );
                        setTenureUnit('years');
                        setTenureText(String(Math.min(40, Math.max(1, Math.round(currentMonths / 12)))));
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all duration-200 ${tenureUnit === 'years' ? 'bg-white text-[#0F766E] shadow-sm' : 'text-[#667085]'}`}
                    >
                      {t('Year', 'વર્ષ')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const currentMonths = Math.min(
                          480,
                          Math.max(1, parseInt(tenureText, 10) || 1) * (tenureUnit === 'years' ? 12 : 1)
                        );
                        setTenureUnit('months');
                        setTenureText(String(currentMonths));
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all duration-200 ${tenureUnit === 'months' ? 'bg-white text-[#0F766E] shadow-sm' : 'text-[#667085]'}`}
                    >
                      {t('Month', 'મહિના')}
                    </button>
                  </div>
                </div>
                <div key={tenureUnit} className="relative animate-switch-pop">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tenureText}
                    onChange={(e) => setTenureText(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder={tenureUnit === 'years' ? 'e.g. 5' : 'e.g. 60'}
                    className="w-full pr-20 pl-4 py-3 rounded-xl bg-[#F8FAFC] border border-[#D0D5DD] font-bold font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white transition-colors"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-[#0F766E]">
                    {tenureUnit === 'years' ? t('Years', 'વર્ષ') : t('Months', 'મહિના')}
                  </span>
                </div>
                <p className="text-[11px] text-[#667085] mt-1.5">{Math.floor(months / 12)} {t('years', 'વર્ષ')} {months % 12} {t('months', 'મહિના')}</p>
              </div>

              <p className="text-[11px] text-[#667085] text-center pt-1">
                {t(
                  'Estimates only • Actual lender terms may vary.',
                  'આ અંદાજિત ગણતરી છે • વાસ્તવિક લોનની શરતો અલગ હોઈ શકે છે.'
                )}
              </p>
            </div>
          </div>
        </div>
      )}

      {selectedTab !== 0 && (
        <div className="space-y-4">
          <h3 className="text-xl font-bold tracking-tight text-[#0F172A]">
            {selectedTab === 1
              ? t('Your history', 'તમારી હિસ્ટરી')
              : t('Financial planner', 'નાણાકીય આયોજન')}
          </h3>
          <p className="text-sm text-[#667085]">
            {selectedTab === 1
              ? t(
                  'Your current calculation is ready to review.',
                  'તમારી હાલની ગણતરી અહીં જોઈ શકો છો.'
                )
              : t(
                  'A clearer view of your borrowing power starts with a few simple numbers.',
                  'થોડી વિગતો ભરીને તમારી લોન ક્ષમતા સમજો.'
                )}
          </p>

          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-6 space-y-3 max-w-xl">
            <p className="text-xs font-bold tracking-wider uppercase text-[#0F766E]">
              {selectedTab === 1
                ? t('LATEST ESTIMATE', 'તાજેતરનો અંદાજ')
                : t('MONTHLY COMMITMENT', 'માસિક જવાબદારી')}
            </p>
            <p className="text-3xl font-extrabold font-mono-nums text-[#0F172A]">{formatMoney(emi)}</p>
            <p className="text-sm text-[#475467]">
              {gujarati
                ? `${formatMoney(principal)} લોન • ${Math.floor(months / 12)} વર્ષ ${months % 12} મહિના • ${rate}% વાર્ષિક`
                : `${formatMoney(principal)} loan • ${Math.floor(months / 12)} years ${months % 12} months • ${rate}% p.a.`}
            </p>
            <button
              type="button"
              onClick={() => setSelectedTab(0)}
              className="px-4 py-2 rounded-xl border border-[#0F766E] text-[#0F766E] text-sm font-semibold hover:bg-[#F0FDFA] transition-colors"
            >
              {t('Edit calculation', 'ગણતરીમાં ફેરફાર કરો')}
            </button>
          </div>

          {selectedTab === 1 && savedHistory.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-3 max-w-xl">
              <p className="text-xs font-bold uppercase tracking-wider text-[#667085]">SAVED ESTIMATES</p>
              <div className="divide-y divide-[#E4E7EC]">
                {savedHistory.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                    <div>
                      <p className="font-bold font-mono-nums text-[#0F172A]">
                        {formatMoney(item.emi)}/mo
                      </p>
                      <p className="text-xs text-[#667085] font-mono-nums">
                        {formatMoney(item.principal)} ·{' '}
                        {item.months % 12 === 0
                          ? `${item.months / 12}y`
                          : `${Math.floor(item.months / 12)}y ${item.months % 12}m`}{' '}
                        · {item.rate}%
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLoanText(String(item.principal));
                        setRateText(String(item.rate));
                        if (item.months % 12 === 0) {
                          setTenureUnit('years');
                          setTenureText(String(Math.max(1, item.months / 12)));
                        } else {
                          setTenureUnit('months');
                          setTenureText(String(Math.max(1, item.months)));
                        }
                        setSelectedTab(0);
                      }}
                      className="text-xs font-semibold text-[#0F766E] hover:underline"
                    >
                      Load
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-[#667085]">
            {t(
              'Tip: Compare offers using the same loan amount and tenure.',
              'સૂચન: સરખામણી કરતી વખતે લોનની રકમ અને સમયગાળો સમાન રાખો.'
            )}
          </p>
        </div>
      )}
    </div>
  );
};
