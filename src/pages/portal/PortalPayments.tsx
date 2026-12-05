import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import PortalShell from '@/components/portal/PortalShell';
import PortalEmptyInquiry from '@/components/portal/PortalEmptyInquiry';
import { Sym } from '@/components/portal/Sym';
import { clientProjectApi } from '@/lib/api';
import { portalProjectName } from '@/lib/clientPortalAggregate';
import { useClientPortalAggregate } from '@/hooks/useClientPortalAggregate';

type Tab = 'invoices' | 'history' | 'quotes';

const money = (n: number | undefined, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR', maximumFractionDigits: 2 }).format(n || 0);

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const muted = { color: 'var(--p-on-surface-variant)' };
const line = { borderColor: 'var(--p-outline-variant)' };
const card = { ...line, background: 'var(--p-surface-container-lowest)' };

function Chip({ status }: { status: string }) {
  const s = (status || '').toUpperCase();
  const tone = /PAID|APPROVED/.test(s) && !/PARTIAL/.test(s)
    ? { background: '#dcf3e7', color: '#1b7f5c' }
    : /FAIL|CANCEL|REJECT/.test(s)
      ? { background: 'var(--p-error-container)', color: 'var(--p-on-error-container)' }
      : { background: '#fdebdd', color: 'var(--p-tertiary)' };
  return (
    <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap" style={tone}>
      {s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
    </span>
  );
}

function Row({ icon, title, detail, amount, status, action, onAction }: {
  icon: string; title: string; detail: string; amount: string; status: string; action?: string; onAction?: () => void;
}) {
  return (
    <li className="flex items-center gap-4 px-4 sm:px-5 py-3.5 border-b last:border-b-0" style={line}>
      <span className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'var(--p-surface-container)', color: 'var(--p-primary)' }}>
        <Sym name={icon} className="text-[20px]" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[14px] font-semibold truncate">{title}</span>
        <span className="block text-[12px] truncate" style={muted}>{detail}</span>
      </span>
      <span className="text-right shrink-0">
        <span className="block text-[14px] font-semibold tabular-nums">{amount}</span>
        <Chip status={status} />
      </span>
      {action && (
        <button type="button" onClick={onAction} className="shrink-0 rounded-lg border px-3 py-1.5 text-[12px] font-semibold hover:bg-black/[0.03]" style={{ ...line, color: 'var(--p-primary)' }}>
          {action}
        </button>
      )}
    </li>
  );
}

export default function PortalPayments({ initialTab = 'invoices' }: { initialTab?: Tab }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [q, setQ] = useState('');
  const { projects, invoices, quotes, isLoading } = useClientPortalAggregate();
  const { data: payments = [] } = useQuery({
    queryKey: ['client-payment-history'],
    queryFn: () => clientProjectApi.paymentHistory(),
    staleTime: 30_000,
  });

  const nameOf = (code?: string) => {
    const p = projects.find((x) => x.code === code);
    return p ? portalProjectName(p) : code || 'Project';
  };
  const resource = (code: string, key: 'invoices' | 'quotation') =>
    navigate(`/portal/workspace-preview?project=${encodeURIComponent(code)}&tab=resource&resource=${key}`);

  const due = invoices.filter((i) => (i.status || '').toUpperCase() === 'PENDING');
  const dueTotal = due.reduce((n, i) => n + (i.amount || 0), 0);
  const paid = payments.filter((p) => p.status === 'PAID');
  const paidTotal = paid.reduce((n, p) => n + (p.amount || 0), 0);
  const openQuotes = quotes.filter((x) => /AWAITING|SENT/.test((x.status || '').toUpperCase()));

  const search = q.trim().toLowerCase();
  const has = (...parts: (string | undefined)[]) => !search || parts.join(' ').toLowerCase().includes(search);
  const shownInvoices = invoices.filter((i) => has(i.reference, nameOf(i.projectCode), i.projectCode));
  const shownPayments = payments.filter((p) => has(p.invoiceReference, p.quoteReference, nameOf(p.projectCode), p.projectCode));
  const shownQuotes = quotes.filter((x) => has(x.reference, nameOf(x.projectCode), x.projectCode));

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: 'invoices', label: 'Invoices', count: invoices.length },
    { key: 'quotes', label: 'Quotations', count: quotes.length },
    { key: 'history', label: 'Payment history', count: payments.length },
  ];

  const empty = {
    invoices: { title: 'No invoices yet', text: 'An invoice appears here after you approve a quotation.' },
    quotes: { title: 'No quotations yet', text: 'We send a quotation after reading your inquiry.' },
    history: { title: 'No payments yet', text: 'Every payment you make is listed here with its reference.' },
  }[tab];
  const count = tab === 'invoices' ? shownInvoices.length : tab === 'quotes' ? shownQuotes.length : shownPayments.length;

  return (
    <PortalShell active="payments">
      <main className="flex-1 min-w-0 overflow-y-auto" style={{ background: 'var(--p-surface)' }}>
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-5 space-y-5">
          <div>
            <h1 className="text-[22px]">Payments</h1>
            <p className="text-[13px]" style={muted}>Your quotations, invoices and everything you have paid.</p>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-24"><Sym name="progress_activity" className="text-[32px] animate-spin" /></div>
          ) : projects.length === 0 ? (
            <PortalEmptyInquiry compact />
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-[1.4fr_1fr_1fr] gap-4">
                <div className="rounded-xl p-5 text-white" style={{ background: 'linear-gradient(135deg, #00373a, #00676a)' }}>
                  <p className="text-[12px] font-semibold uppercase tracking-wider opacity-75">Due now</p>
                  <p className="text-[34px] font-semibold tabular-nums leading-tight">{money(dueTotal)}</p>
                  <p className="text-[12.5px] opacity-85">
                    {due.length ? `${due.length} invoice${due.length === 1 ? '' : 's'} waiting for payment` : 'Nothing to pay right now.'}
                  </p>
                  {due[0] && (
                    <button type="button" onClick={() => resource(due[0].projectCode, 'invoices')} className="mt-3 rounded-lg bg-white px-4 py-2 text-[13px] font-semibold" style={{ color: 'var(--p-primary)' }}>
                      Pay {due[0].reference}
                    </button>
                  )}
                </div>
                <button type="button" onClick={() => setTab('history')} className="rounded-xl border p-5 text-left card-hover" style={card}>
                  <p className="text-[12px] font-semibold uppercase tracking-wider" style={muted}>Paid so far</p>
                  <p className="text-[28px] font-semibold tabular-nums">{money(paidTotal)}</p>
                  <p className="text-[12.5px]" style={muted}>{paid.length} payment{paid.length === 1 ? '' : 's'}</p>
                </button>
                <button type="button" onClick={() => setTab('quotes')} className="rounded-xl border p-5 text-left card-hover" style={card}>
                  <p className="text-[12px] font-semibold uppercase tracking-wider" style={muted}>Waiting for your approval</p>
                  <p className="text-[28px] font-semibold tabular-nums">{openQuotes.length}</p>
                  <p className="text-[12.5px]" style={muted}>quotation{openQuotes.length === 1 ? '' : 's'} to review</p>
                </button>
              </div>

              <section className="rounded-xl border" style={card}>
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b" style={line}>
                  <div className="flex gap-5">
                    {tabs.map((t) => (
                      <button key={t.key} type="button" onClick={() => setTab(t.key)} className="text-[13px] font-semibold pb-1 border-b-2" style={tab === t.key ? { borderColor: 'var(--p-primary)' } : { borderColor: 'transparent', ...muted }}>
                        {t.label} <span className="font-normal opacity-60">{t.count}</span>
                      </button>
                    ))}
                  </div>
                  <label className="h-9 w-full sm:w-64 flex items-center gap-2 rounded-lg border px-3" style={line}>
                    <Sym name="search" className="text-[18px]" style={muted} />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search project or number" className="flex-1 min-w-0 bg-transparent border-none outline-none focus:ring-0 text-[13px]" />
                  </label>
                </div>

                {count === 0 ? (
                  <div className="py-14 px-6 text-center">
                    <Sym name={tab === 'quotes' ? 'request_quote' : tab === 'history' ? 'history' : 'receipt_long'} className="text-[36px] opacity-30" />
                    <p className="mt-2 text-[14px] font-semibold">{search ? 'Nothing matches your search' : empty.title}</p>
                    {!search && <p className="text-[12.5px]" style={muted}>{empty.text}</p>}
                  </div>
                ) : (
                  <ul>
                    {tab === 'invoices' && shownInvoices.map((i) => (
                      <Row key={i.id} icon="receipt_long" title={nameOf(i.projectCode)} detail={i.reference} amount={money(i.amount, i.currency)} status={i.status}
                        action={(i.status || '').toUpperCase() === 'PENDING' ? 'Pay' : 'View'} onAction={() => resource(i.projectCode, 'invoices')} />
                    ))}
                    {tab === 'quotes' && shownQuotes.map((x) => (
                      <Row key={x.id} icon="request_quote" title={nameOf(x.projectCode)} detail={x.reference} amount={money(x.total, x.currency)} status={x.status}
                        action={/AWAITING|SENT/.test((x.status || '').toUpperCase()) ? 'Review' : 'View'} onAction={() => resource(x.projectCode, 'quotation')} />
                    ))}
                    {tab === 'history' && shownPayments.map((p) => (
                      <Row key={p.id} icon="payments" title={nameOf(p.projectCode)}
                        detail={[p.invoiceReference, when(p.paidAt || p.createdAt), p.linkCode && `Ref ${p.linkCode}`].filter(Boolean).join(' · ')}
                        amount={money(p.amount, p.currency)} status={p.status} />
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </main>
    </PortalShell>
  );
}
