import { portalProjectName } from '@/lib/clientPortalAggregate';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PortalShell from '@/components/portal/PortalShell';
import PortalEmptyInquiry from '@/components/portal/PortalEmptyInquiry';
import { Sym } from '@/components/portal/Sym';
import { STAGES, STAGE_INDEX, stageDef, statusLabelFor, type StageKey } from '@/components/manufacturing/stages';
import { getUserEmailFromToken } from '@/lib/api';
import { useClientPortalAggregate } from '@/hooks/useClientPortalAggregate';

/** Plain-language meaning of each stage: what is happening, and whether the client has to do anything. */
const STAGE_HELP: Record<StageKey, { icon: string; short: string; now: string }> = {
  INQUIRY: { icon: 'inbox', short: 'We read your requirement', now: 'We have your inquiry and are preparing a quotation.' },
  QUOTATION: { icon: 'request_quote', short: 'You review the price', now: 'Check the quotation, then approve it or ask for changes.' },
  INVOICING: { icon: 'receipt_long', short: 'Advance payment', now: 'The advance payment is collected before design work starts.' },
  DESIGNING: { icon: 'draw', short: 'We create the design', now: 'Our team is working on your design.' },
  SAMPLING: { icon: 'content_cut', short: 'You approve a sample', now: 'A sample is being made for you to check.' },
  PRODUCTION: { icon: 'factory', short: 'Your order is made', now: 'Your order is in production.' },
  DELIVERED: { icon: 'local_shipping', short: 'Order reaches you', now: 'This project has been delivered.' },
};

const PAGE_SIZE = 8;

const IMAGE = /\.(png|jpe?g|webp|gif)(\?|$)/i;

type Filter = 'all' | 'action' | 'active' | 'done';
type View = 'list' | 'cards' | 'board';

const VIEW_KEY = 'portal-home-view';
const VIEWS: { key: View; icon: string; label: string }[] = [
  { key: 'list', icon: 'view_list', label: 'List' },
  { key: 'cards', icon: 'grid_view', label: 'Cards' },
  { key: 'board', icon: 'view_kanban', label: 'Stages' },
];

type Task = { id: string; icon: string; title: string; detail: string; cta: string; to: string; projectCode: string };

const card = { background: 'var(--p-surface-container-lowest)', borderColor: 'var(--p-outline-variant)' };
const muted = { color: 'var(--p-on-surface-variant)' };

const workspace = (code: string) => `/portal/workspace-preview?project=${encodeURIComponent(code)}`;

function StageBar({ stage }: { stage: StageKey }) {
  const current = STAGE_INDEX[stage] ?? 0;
  return (
    <span className="flex gap-[3px]" aria-label={`Step ${current + 1} of ${STAGES.length}: ${stageDef(stage).label}`}>
      {STAGES.map((s, i) => (
        <span key={s.key} className="h-1 flex-1 rounded-full" style={{ background: i <= current ? 'var(--p-primary)' : 'var(--p-surface-container-high)' }} />
      ))}
    </span>
  );
}

/** Project picture: the latest shared image, else the project's initial on a quiet gradient. */
function Cover({ src, name, className }: { src?: string; name: string; className: string }) {
  return src ? (
    <img src={src} alt="" loading="lazy" className={`${className} object-cover`} />
  ) : (
    <span aria-hidden className={`${className} flex items-center justify-center font-semibold`} style={{ background: 'linear-gradient(135deg, #d8f3f0, #cfdfde)', color: 'var(--p-primary)' }}>
      {name.startsWith('Project ') ? name.slice(-2) : name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export default function PortalHome() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState<View>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return saved === 'cards' || saved === 'board' ? saved : 'list';
  });
  const { projects, threads, files, quotes, invoices, activities, isLoading } = useClientPortalAggregate();

  const chooseView = (v: View) => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };

  const firstName = getUserEmailFromToken()?.split('@')[0].split(/[._\d]+/).filter(Boolean)[0] || 'there';
  const stageOf = (p: (typeof projects)[number]) => (p.currentStage || 'INQUIRY') as StageKey;
  const nameOf = (code: string) => {
    const p = projects.find((x) => x.code === code);
    return p ? portalProjectName(p) : code;
  };

  const covers = useMemo(() => {
    const m = new Map<string, string>();
    files.forEach((x) => {
      if (!m.has(x.projectCode) && IMAGE.test(x.url)) m.set(x.projectCode, x.url);
    });
    return m;
  }, [files]);

  const openQuotes = quotes.filter((q) => /AWAITING|SENT/.test((q.status || '').toUpperCase()));
  const dueInvoices = invoices.filter((i) => (i.status || '').toUpperCase() === 'PENDING');
  const unreadByProject = (code: string) => threads.filter((t) => t.projectCode === code && t.unread).length;
  const unreadTotal = threads.filter((t) => t.unread).length;

  const tasks: Task[] = [
    ...openQuotes.map((q) => ({ id: `q${q.id}`, icon: 'request_quote', title: `Approve quotation ${q.reference}`, detail: nameOf(q.projectCode), cta: 'Review', to: workspace(q.projectCode), projectCode: q.projectCode })),
    ...dueInvoices.map((i) => ({ id: `i${i.id}`, icon: 'payments', title: `Pay invoice ${i.reference}`, detail: nameOf(i.projectCode), cta: 'Pay', to: '/portal/invoices', projectCode: i.projectCode })),
    ...projects.filter((p) => unreadByProject(p.code) > 0).map((p) => ({ id: `m${p.code}`, icon: 'forum', title: `Reply to the studio (${unreadByProject(p.code)} new)`, detail: portalProjectName(p), cta: 'Open', to: workspace(p.code), projectCode: p.code })),
  ];
  const needsAction = new Set(tasks.map((t) => t.projectCode));

  /** The project to put in front: the furthest along that is not delivered yet. */
  const featured = [...projects]
    .filter((p) => p.currentStage !== 'DELIVERED')
    .sort((a, b) => (STAGE_INDEX[stageOf(b)] ?? 0) - (STAGE_INDEX[stageOf(a)] ?? 0))[0] ?? projects[0];

  /** Newest updates, with repeats of one message (quote v9, v10…) shown once. */
  const feed = useMemo(() => {
    const seen = new Set<string>();
    return activities
      .filter((a) => {
        const key = `${a.projectCode}|${a.title}|${a.body.replace(/\bv?\d+\b/g, '')}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 7);
  }, [activities]);

  const matches = projects.filter((p) => {
    const q = search.trim().toLowerCase();
    if (q && !`${portalProjectName(p)} ${p.code}`.toLowerCase().includes(q)) return false;
    if (filter === 'action') return needsAction.has(p.code);
    if (filter === 'active') return p.currentStage !== 'DELIVERED';
    if (filter === 'done') return p.currentStage === 'DELIVERED';
    return true;
  });
  const visible = showAll || search || view === 'board' ? matches : matches.slice(0, PAGE_SIZE);

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: projects.length },
    { key: 'action', label: 'Needs you', count: projects.filter((p) => needsAction.has(p.code)).length },
    { key: 'active', label: 'In progress', count: projects.filter((p) => p.currentStage !== 'DELIVERED').length },
    { key: 'done', label: 'Delivered', count: projects.filter((p) => p.currentStage === 'DELIVERED').length },
  ];

  const stats = [
    { label: 'Active projects', value: projects.filter((p) => p.currentStage !== 'DELIVERED').length, to: '/portal/workspace-preview' },
    { label: 'Quotations to approve', value: openQuotes.length, to: '/portal/activity' },
    { label: 'Invoices due', value: dueInvoices.length, to: '/portal/invoices' },
    { label: 'Unread replies', value: unreadTotal, to: '/portal/workspace-preview' },
  ];

  const panel = 'rounded-xl border';

  return (
    <PortalShell active="home" search={search} onSearchChange={setSearch}>
      <main className="flex-1 min-w-0 overflow-y-auto" style={{ background: 'var(--p-surface)' }}>
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-[22px] leading-tight capitalize">Welcome back, {firstName}</h1>
              <p className="text-[13px]" style={muted}>Your manufacturing projects with Studio Sara</p>
            </div>
            <button type="button" onClick={() => navigate('/inquiry')} className="flex items-center gap-1.5 rounded-lg px-4 py-2.5 text-[13px] font-semibold text-white" style={{ background: 'var(--p-primary)' }}>
              <Sym name="add" className="text-[18px]" />
              New project
            </button>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-24">
              <Sym name="progress_activity" className="text-[32px] animate-spin" style={{ color: 'var(--p-primary)' }} />
            </div>
          ) : !featured ? (
            <PortalEmptyInquiry />
          ) : (
            <>
              <div className={`${panel} grid grid-cols-2 lg:grid-cols-4`} style={card}>
                {stats.map((x, i) => (
                  <button key={x.label} type="button" onClick={() => navigate(x.to)} className={`px-5 py-3 text-left hover:bg-black/[0.02] ${i ? 'lg:border-l' : ''}`} style={{ borderColor: 'var(--p-outline-variant)' }}>
                    <span className="block text-[24px] font-semibold tabular-nums" style={{ color: x.value ? 'var(--p-on-surface)' : 'var(--p-outline)' }}>{x.value}</span>
                    <span className="block text-[12px]" style={muted}>{x.label}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-5">
                <section className={`rounded-xl overflow-hidden text-white grid ${covers.get(featured.code) ? 'sm:grid-cols-[minmax(0,1fr)_220px]' : ''}`} style={{ background: 'linear-gradient(135deg, #00373a, #00676a)' }}>
                  <div className="p-6 flex flex-col">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] opacity-70">Furthest along · {featured.code}</p>
                    <h2 className="text-[26px] leading-tight mt-1">{portalProjectName(featured)}</h2>
                    <p className="text-[13px] mt-2 opacity-90 max-w-md">{(STAGE_HELP[stageOf(featured)] ?? STAGE_HELP.INQUIRY).now}</p>
                    <ol className="mt-6 flex items-start">
                      {STAGES.map((st, i) => {
                        const cur = STAGE_INDEX[stageOf(featured)] ?? 0;
                        return (
                          <li key={st.key} className="flex-1 min-w-0 relative text-center">
                            {i > 0 && <span aria-hidden className="absolute top-[9px] right-1/2 w-full h-0.5" style={{ background: i <= cur ? '#8fd4d0' : 'rgba(255,255,255,0.22)' }} />}
                            <span className="relative mx-auto w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold" style={i < cur ? { background: '#8fd4d0', color: '#00282a' } : i === cur ? { background: '#fff', color: '#00676a', boxShadow: '0 0 0 4px rgba(255,255,255,0.25)' } : { background: '#2b6f72', color: '#cfe8e7' }}>
                              {i < cur ? '✓' : i + 1}
                            </span>
                            <span className={`block mt-1.5 text-[10px] truncate ${i === cur ? 'font-bold' : 'opacity-70'} ${i === cur ? '' : 'hidden md:block'}`}>{st.label}</span>
                          </li>
                        );
                      })}
                    </ol>
                    <div className="mt-6 flex flex-wrap gap-2">
                      <button type="button" onClick={() => navigate(workspace(featured.code))} className="rounded-lg bg-white px-4 py-2 text-[13px] font-semibold" style={{ color: 'var(--p-primary)' }}>Open chat</button>
                      <button type="button" onClick={() => navigate(`${workspace(featured.code)}&tab=resource&resource=quotation`)} className="rounded-lg border border-white/30 px-4 py-2 text-[13px] font-semibold hover:bg-white/10">View quotation</button>
                    </div>
                  </div>
                  {covers.get(featured.code) && <img src={covers.get(featured.code)} alt="" className="hidden sm:block w-full h-full object-cover" />}
                </section>

                <section className={`${panel} flex flex-col`} style={card}>
                  <h3 className="px-4 py-3 border-b text-[14px] font-semibold flex justify-between" style={{ borderColor: 'var(--p-outline-variant)' }}>
                    Your to-do <span style={muted}>{tasks.length}</span>
                  </h3>
                  {tasks.length === 0 ? (
                    <p className="p-6 text-[13px] text-center" style={muted}>You are all caught up.</p>
                  ) : (
                    <ul className="max-h-[250px] overflow-y-auto">
                      {tasks.map((t) => (
                        <li key={t.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--p-outline-variant)' }}>
                          <button type="button" onClick={() => navigate(t.to)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-black/[0.02]">
                            <Sym name={t.icon} className="text-[19px] shrink-0" style={{ color: 'var(--p-primary)' }} />
                            <span className="flex-1 min-w-0">
                              <span className="block text-[13px] font-semibold truncate">{t.title}</span>
                              <span className="block text-[11px] truncate" style={muted}>{t.detail}</span>
                            </span>
                            <span className="text-[12px] font-semibold shrink-0" style={{ color: 'var(--p-primary)' }}>{t.cta}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-5 items-start">
                <section className={`${panel} min-w-0`} style={card}>
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b" style={{ borderColor: 'var(--p-outline-variant)' }}>
                    <div className="flex flex-wrap gap-4">
                      {filters.map((f) => (
                        <button key={f.key} type="button" onClick={() => { setFilter(f.key); setShowAll(false); }} className="text-[13px] font-semibold pb-1 border-b-2" style={filter === f.key ? { borderColor: 'var(--p-primary)', color: 'var(--p-on-surface)' } : { borderColor: 'transparent', ...muted }}>
                          {f.label} <span className="font-normal opacity-60">{f.count}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex rounded-lg border p-0.5" style={{ borderColor: 'var(--p-outline-variant)' }} role="group" aria-label="Choose how to see projects">
                      {VIEWS.map((v) => (
                        <button key={v.key} type="button" onClick={() => chooseView(v.key)} aria-pressed={view === v.key} title={v.label} className="flex rounded-md px-2 py-1" style={view === v.key ? { background: 'var(--p-primary)', color: '#fff' } : muted}>
                          <Sym name={v.icon} className="text-[17px]" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {matches.length === 0 ? (
                    <p className="py-12 text-center text-[13px]" style={muted}>No projects here.</p>
                  ) : view === 'list' ? (
                    <ul>
                      {visible.map((p) => (
                        <li key={p.code} className="border-b last:border-b-0" style={{ borderColor: 'var(--p-outline-variant)' }}>
                          <button type="button" onClick={() => navigate(workspace(p.code))} className="w-full flex items-center gap-4 px-4 py-3 text-left hover:bg-black/[0.02]">
                            <Cover src={covers.get(p.code)} name={portalProjectName(p)} className="w-12 h-12 rounded-lg shrink-0 text-[13px]" />
                            <span className="flex-1 min-w-0">
                              <span className="block text-[14px] font-semibold truncate">{portalProjectName(p)}</span>
                              <span className="block text-[11px]" style={muted}>{p.code}</span>
                            </span>
                            <span className="hidden sm:block w-44 shrink-0">
                              <span className="block text-[12px] font-semibold mb-1 truncate">{statusLabelFor(stageOf(p), p.currentStatus)}</span>
                              <StageBar stage={stageOf(p)} />
                            </span>
                            <span className="w-20 shrink-0 text-right">
                              {needsAction.has(p.code) && <span className="rounded-md px-2 py-1 text-[10px] font-bold" style={{ background: '#fdebdd', color: 'var(--p-tertiary)' }}>Needs you</span>}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : view === 'cards' ? (
                    <ul className="p-4 grid grid-cols-2 xl:grid-cols-3 gap-3">
                      {visible.map((p) => (
                        <li key={p.code}>
                          <button type="button" onClick={() => navigate(workspace(p.code))} className="w-full rounded-xl border overflow-hidden text-left card-hover" style={card}>
                            <Cover src={covers.get(p.code)} name={portalProjectName(p)} className="w-full h-28 text-[28px]" />
                            <span className="block p-3">
                              <span className="block text-[13px] font-semibold truncate">{portalProjectName(p)}</span>
                              <span className="block text-[11px] mb-2 truncate" style={muted}>{statusLabelFor(stageOf(p), p.currentStatus)}</span>
                              <StageBar stage={stageOf(p)} />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="flex gap-3 overflow-x-auto p-4">
                      {STAGES.map((st) => {
                        const inStage = matches.filter((p) => stageOf(p) === st.key);
                        return (
                          <div key={st.key} className="w-52 shrink-0 rounded-lg p-2" style={{ background: 'var(--p-surface-container-low)' }}>
                            <p className="text-[12px] font-semibold flex justify-between px-1">{st.label} <span style={muted}>{inStage.length}</span></p>
                            <p className="text-[11px] mb-2 px-1" style={muted}>{STAGE_HELP[st.key].short}</p>
                            <ul className="space-y-2 max-h-[460px] overflow-y-auto">
                              {inStage.map((p) => (
                                <li key={p.code}>
                                  <button type="button" onClick={() => navigate(workspace(p.code))} className="w-full rounded-lg border p-2.5 text-left card-hover" style={card}>
                                    <span className="block text-[12px] font-semibold">{portalProjectName(p)}</span>
                                    <span className="block text-[11px]" style={muted}>{statusLabelFor(st.key, p.currentStatus)}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {matches.length > visible.length && (
                    <button type="button" onClick={() => setShowAll(true)} className="w-full border-t py-2.5 text-[13px] font-semibold" style={{ borderColor: 'var(--p-outline-variant)', color: 'var(--p-primary)' }}>
                      Show all {matches.length}
                    </button>
                  )}
                </section>

                <section className={panel} style={card}>
                  <h3 className="px-4 py-3 border-b text-[14px] font-semibold" style={{ borderColor: 'var(--p-outline-variant)' }}>Latest from the studio</h3>
                  {feed.length === 0 ? (
                    <p className="p-6 text-[13px] text-center" style={muted}>No updates yet.</p>
                  ) : (
                    <ol className="p-4">
                      {feed.map((a, i) => (
                        <li key={a.id} className="relative pl-5 pb-4 last:pb-0">
                          {i < feed.length - 1 && <span aria-hidden className="absolute left-[3px] top-3 bottom-0 w-px" style={{ background: 'var(--p-outline-variant)' }} />}
                          <span aria-hidden className="absolute left-0 top-1.5 w-[7px] h-[7px] rounded-full" style={{ background: a.unread ? 'var(--p-primary)' : 'var(--p-outline-variant)' }} />
                          <button type="button" onClick={() => navigate(a.to)} className="text-left w-full">
                            <span className="block text-[12.5px] font-semibold line-clamp-2">{a.body.replace(/^System:\s*/, '') || a.title}</span>
                            <span className="block text-[11px]" style={muted}>{a.projectTitle} · {a.time}</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      </main>
    </PortalShell>
  );
}
