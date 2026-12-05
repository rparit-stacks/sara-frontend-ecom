import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PortalShell from '@/components/portal/PortalShell';
import PortalEmptyInquiry from '@/components/portal/PortalEmptyInquiry';
import { Sym } from '@/components/portal/Sym';
import FilePreviewModal from '@/components/portal/FilePreviewModal';
import { KIND_META } from '@/components/portal/FileTileGrid';
import { fileKind, portalProjectName, type PortalFileItem } from '@/lib/clientPortalAggregate';
import { useClientPortalAggregate } from '@/hooks/useClientPortalAggregate';

const IMAGE = /\.(png|jpe?g|webp|gif)(\?|$)/i;
/** Uploads are often stored under random ids; those names mean nothing to a client. */
const RANDOM_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-|^[0-9a-f]{20,}|^(?=[a-z0-9]*\d)[a-z0-9]{18,}\./;

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function label(f: PortalFileItem) {
  if (!RANDOM_NAME.test(f.name)) return f.name;
  const ext = f.name.split('.').pop()?.toUpperCase() ?? 'FILE';
  const kind = IMAGE.test(f.url) ? 'Image'
    : /^(M4A|MP3|WAV|OGG|AAC)$/.test(ext) ? 'Voice or audio'
    : /^(MP4|MOV|WEBM)$/.test(ext) ? 'Video'
    : 'Document';
  return `${kind} (${ext})`;
}

export default function PortalFiles() {
  const navigate = useNavigate();
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [q, setQ] = useState('');
  const [project, setProject] = useState<string>('all');
  const [type, setType] = useState<'all' | 'images' | 'docs'>('all');
  const { projects, files, isLoading } = useClientPortalAggregate();

  const nameOf = (code: string) => {
    const p = projects.find((x) => x.code === code);
    return p ? portalProjectName(p) : code;
  };

  const folders = projects
    .map((p) => ({ code: p.code, name: portalProjectName(p), items: files.filter((f) => f.projectCode === p.code) }))
    .filter((x) => x.items.length > 0);

  const shown = files.filter((f) => {
    if (project !== 'all' && f.projectCode !== project) return false;
    if (type === 'images' && !IMAGE.test(f.url)) return false;
    if (type === 'docs' && IMAGE.test(f.url)) return false;
    const s = q.trim().toLowerCase();
    return !s || `${label(f)} ${f.name} ${nameOf(f.projectCode)}`.toLowerCase().includes(s);
  });

  const muted = { color: 'var(--p-on-surface-variant)' };
  const line = { borderColor: 'var(--p-outline-variant)' };
  const folderRow = (code: string, name: string, count: number, icon: string) => (
    <button
      key={code}
      type="button"
      onClick={() => setProject(code)}
      className="shrink-0 md:w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-black/[0.04]"
      style={project === code ? { background: 'var(--p-primary-fixed)', color: 'var(--p-primary)' } : undefined}
    >
      <Sym name={project === code ? 'folder_open' : icon} className="text-[19px]" />
      <span className="flex-1 min-w-0 text-[13px] font-semibold truncate max-w-[160px] md:max-w-none">{name}</span>
      <span className="text-[11px] opacity-60">{count}</span>
    </button>
  );

  return (
    <PortalShell active="files">
      <div className="flex-1 flex flex-col md:flex-row min-w-0 overflow-hidden">
        {folders.length > 0 && (
          <aside className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r p-2 flex md:block gap-1 overflow-auto" style={{ ...line, background: 'var(--p-surface-container-lowest)' }}>
            <p className="hidden md:block px-3 pt-2 pb-2 text-[11px] font-bold uppercase tracking-wider" style={muted}>Folders</p>
            {folderRow('all', 'All files', files.length, 'folder')}
            {folders.map((x) => folderRow(x.code, x.name, x.items.length, 'folder'))}
          </aside>
        )}

        <main className="flex-1 min-w-0 overflow-y-auto" style={{ background: 'var(--p-surface)' }}>
          <div className="sticky top-0 z-10 border-b px-4 sm:px-6 py-3 flex flex-wrap items-center gap-3" style={{ ...line, background: 'var(--p-surface-container-lowest)' }}>
            <div className="mr-auto min-w-0">
              <h1 className="text-[18px] truncate">{project === 'all' ? 'All files' : nameOf(project)}</h1>
              <p className="text-[12px]" style={muted}>{shown.length} file{shown.length === 1 ? '' : 's'} shared between you and the studio</p>
            </div>
            <label className="h-9 w-full sm:w-56 flex items-center gap-2 rounded-lg border px-3" style={line}>
              <Sym name="search" className="text-[18px]" style={muted} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="flex-1 min-w-0 bg-transparent border-none outline-none focus:ring-0 text-[13px]" />
            </label>
            <div className="flex rounded-lg border p-0.5 text-[12px] font-semibold" style={line}>
              {(['all', 'images', 'docs'] as const).map((t) => (
                <button key={t} type="button" onClick={() => setType(t)} className="rounded-md px-3 py-1" style={type === t ? { background: 'var(--p-primary)', color: '#fff' } : muted}>
                  {t === 'all' ? 'All' : t === 'images' ? 'Images' : 'Documents'}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border p-0.5" style={line}>
              {(['grid', 'list'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} aria-label={`${v} view`} className="flex rounded-md px-2 py-1" style={view === v ? { background: 'var(--p-primary)', color: '#fff' } : muted}>
                  <Sym name={v === 'grid' ? 'grid_view' : 'view_list'} className="text-[17px]" />
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 sm:p-6">
            {isLoading ? (
              <div className="flex justify-center py-20"><Sym name="progress_activity" className="text-[28px] animate-spin" /></div>
            ) : projects.length === 0 ? (
              <PortalEmptyInquiry compact />
            ) : shown.length === 0 ? (
              <div className="text-center py-20" style={muted}>
                <Sym name="folder_open" className="text-[40px] opacity-40" />
                <p className="mt-2 text-[14px]">{files.length ? 'No files match.' : 'No files shared yet.'}</p>
              </div>
            ) : view === 'grid' ? (
              <ul className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
                {shown.map((f) => {
                  const k = KIND_META[fileKind(f.url)];
                  return (
                    <li key={f.id}>
                      <button type="button" onClick={() => setPreview({ url: f.url, name: label(f) })} className="w-full rounded-xl border overflow-hidden text-left card-hover" style={{ ...line, background: 'var(--p-surface-container-lowest)' }}>
                        {IMAGE.test(f.url) ? (
                          <img src={f.url} alt="" loading="lazy" className="w-full aspect-square object-cover" />
                        ) : (
                          <span className="w-full aspect-square flex items-center justify-center" style={{ background: k.bg, color: k.fg }}>
                            <Sym name={k.icon} className="text-[40px]" />
                          </span>
                        )}
                        <span className="block px-3 py-2">
                          <span className="block text-[12.5px] font-semibold truncate">{label(f)}</span>
                          <span className="block text-[11px] truncate" style={muted}>
                            {[project === 'all' ? nameOf(f.projectCode) : f.authorName, when(f.createdAt)].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="rounded-xl border overflow-hidden" style={{ ...line, background: 'var(--p-surface-container-lowest)' }}>
                {shown.map((f, i) => {
                  const k = KIND_META[fileKind(f.url)];
                  return (
                    <li key={f.id} className={`flex items-center gap-3 px-4 py-2.5 ${i ? 'border-t' : ''}`} style={line}>
                      {IMAGE.test(f.url) ? (
                        <img src={f.url} alt="" loading="lazy" className="w-10 h-10 rounded-md object-cover shrink-0" />
                      ) : (
                        <span className="w-10 h-10 rounded-md flex items-center justify-center shrink-0" style={{ background: k.bg, color: k.fg }}><Sym name={k.icon} className="text-[18px]" /></span>
                      )}
                      <button type="button" onClick={() => setPreview({ url: f.url, name: label(f) })} className="flex-1 min-w-0 text-left">
                        <span className="block text-[13px] font-semibold truncate">{label(f)}</span>
                        <span className="block text-[11px] truncate" style={muted}>{[nameOf(f.projectCode), f.authorName, when(f.createdAt)].filter(Boolean).join(' · ')}</span>
                      </button>
                      <button type="button" onClick={() => navigate(`/portal/workspace-preview?project=${encodeURIComponent(f.projectCode)}`)} title="Open the chat" className="p-1.5 rounded hover:bg-black/5">
                        <Sym name="forum" className="text-[18px]" style={muted} />
                      </button>
                      <a href={f.url} target="_blank" rel="noreferrer" title="Download" className="p-1.5 rounded hover:bg-black/5">
                        <Sym name="download" className="text-[18px]" style={{ color: 'var(--p-primary)' }} />
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </main>
      </div>

      <FilePreviewModal open={preview != null} url={preview?.url ?? null} fileName={preview?.name} onClose={() => setPreview(null)} />
    </PortalShell>
  );
}
