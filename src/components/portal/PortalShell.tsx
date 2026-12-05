import { useEffect, useState, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sym } from './Sym';
import { getUserEmailFromToken } from '@/lib/api';
import '@/pages/portal/portal.css';

type RailKey = 'home' | 'dms' | 'activity' | 'files' | 'payments' | 'more';

/**
 * Shared chrome for every Manufacturing Portal screen:
 *  - one top bar: brand, four menu items, search (only on pages that filter), account menu
 *  - the same four items as a bottom bar on phones
 *  - a slot for the page's own secondary sidebar + main + right pane
 *
 * Self-contained: all colors come from `.portal-root` CSS variables so the
 * rest of the StudioSara app is untouched.
 */
export default function PortalShell({
  active = 'home',
  children,
  search,
  onSearchChange,
}: {
  active?: RailKey;
  children: ReactNode;
  search?: string;
  onSearchChange?: (v: string) => void;
}) {
  const navigate = useNavigate();
  const [localSearch, setLocalSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const email = getUserEmailFromToken() || 'guest@studiosara.com';
  const initials = email.slice(0, 2).toUpperCase();
  const displayName = email.split('@')[0].replace(/[._]/g, ' ');

  const searchValue = search ?? localSearch;
  const setSearch = onSearchChange ?? setLocalSearch;

  const logout = () => {
    localStorage.removeItem('authToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('authEmail');
    navigate('/login', { replace: true });
  };

  // lock body scroll while the portal (full-screen app shell) is mounted
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const rail: { key: RailKey; icon: string; label: string; to: string }[] = [
    { key: 'home', icon: 'home', label: 'Home', to: '/portal' },
    { key: 'dms', icon: 'forum', label: 'Projects', to: '/portal/workspace-preview' },
    { key: 'files', icon: 'folder', label: 'Files', to: '/portal/files' },
    { key: 'payments', icon: 'payments', label: 'Payments', to: '/portal/invoices' },
  ];

  return (
    <div className="portal-root">
      <header
        className="h-16 flex items-center gap-3 sm:gap-6 px-4 sm:px-8 border-b shrink-0 z-40"
        style={{ background: 'var(--p-surface-container-lowest)', borderColor: 'var(--p-outline-variant)' }}
      >
        <button type="button" onClick={() => navigate('/portal')} className="shrink-0 text-[24px] leading-none font-cursive" style={{ color: 'var(--p-primary)' }}>
          Studio <span style={{ color: 'var(--p-on-surface)' }}>Sara</span>
        </button>

        <nav className="hidden md:flex items-center gap-1">
          {rail.map((item) => {
            const on = item.key === active;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.to)}
                aria-current={on ? 'page' : undefined}
                className="flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold transition-colors hover:bg-black/5"
                style={on ? { background: 'var(--p-primary-fixed)', color: 'var(--p-primary)' } : { color: 'var(--p-on-surface-variant)' }}
              >
                <Sym name={item.icon} className="text-[18px]" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex-1 min-w-0 flex justify-end">
          {onSearchChange && (
            <label className="w-full max-w-xs h-9 rounded-full border flex items-center gap-2 px-3" style={{ borderColor: 'var(--p-outline-variant)', background: 'var(--p-surface)' }}>
              <Sym name="search" className="text-[18px]" style={{ color: 'var(--p-on-surface-variant)' }} />
              <input
                value={searchValue}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search projects"
                className="bg-transparent border-none outline-none focus:ring-0 text-[13px] w-full min-w-0"
              />
            </label>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button type="button" onClick={() => navigate('/portal/activity')} className="msym" style={{ color: active === 'activity' ? 'var(--p-primary)' : 'var(--p-on-surface-variant)' }} aria-label="Updates">
            notifications
          </button>
          <div className="relative">
            <button
              onClick={() => setMenuOpen((o) => !o)}
              className="flex items-center gap-2 group"
            >
              <span className="text-[13px] font-semibold hidden lg:inline capitalize" style={{ color: 'var(--p-on-surface)' }}>
                {displayName}
              </span>
              <div className="w-9 h-9 rounded-full flex items-center justify-center text-white text-[11px] font-bold" style={{ background: 'var(--p-primary)' }}>
                {initials}
              </div>
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div
                  className="absolute right-0 top-10 w-60 rounded-lg border py-1.5 z-50 shadow-xl"
                  style={{ background: 'var(--p-surface-container-lowest)', borderColor: 'var(--p-outline-variant)' }}
                >
                  <div className="px-4 py-2 border-b" style={{ borderColor: 'var(--p-outline-variant)' }}>
                    <p className="text-[13px] font-bold capitalize" style={{ color: 'var(--p-on-surface)' }}>{displayName}</p>
                    <p className="text-[11px] truncate" style={{ color: 'var(--p-on-surface-variant)' }}>{email}</p>
                  </div>
                  {[
                    { icon: 'history', label: 'Payment history', action: () => navigate('/portal/payment-history') },
                    { icon: 'person', label: 'Profile', action: () => navigate('/portal/profile') },
                    { icon: 'notifications', label: 'Notification settings', action: () => navigate('/portal/settings') },
                    { icon: 'storefront', label: 'Back to Studio Sara', action: () => navigate('/dashboard') },
                    { icon: 'language', label: 'View website', action: () => navigate('/') },
                  ].map((m) => (
                    <button
                      key={m.label}
                      onClick={() => { setMenuOpen(false); m.action(); }}
                      className="w-full text-left px-4 py-2 text-[13px] flex items-center gap-3 hover:bg-black/5 transition-colors"
                      style={{ color: 'var(--p-on-surface)' }}
                    >
                      <Sym name={m.icon} className="text-[18px]" style={{ color: 'var(--p-on-surface-variant)' }} />
                      {m.label}
                    </button>
                  ))}
                  <div className="border-t my-1" style={{ borderColor: 'var(--p-outline-variant)' }} />
                  <button
                    onClick={() => { setMenuOpen(false); logout(); }}
                    className="w-full text-left px-4 py-2 text-[13px] flex items-center gap-3 hover:bg-black/5 transition-colors"
                    style={{ color: 'var(--p-error)' }}
                  >
                    <Sym name="logout" className="text-[18px]" />
                    Log out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* ---- Page content (secondary sidebar + main + optional right pane) ---- */}
        {children}
      </div>

      {/* ---- Bottom nav (mobile only — replaces the top menu below md) ---- */}
      <nav
        className="bottom-nav md:hidden flex items-center justify-around border-t shrink-0 z-30"
        style={{ background: 'var(--p-surface-container-lowest)', borderColor: 'var(--p-outline-variant)' }}
      >
        {rail.map((item) => {
          const on = item.key === active;
          return (
            <button
              key={item.key}
              onClick={() => navigate(item.to)}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-w-0"
            >
              <span
                className={`msym ${on ? 'fill' : ''}`}
                style={{ color: on ? 'var(--p-primary)' : 'var(--p-on-surface-variant)' }}
              >
                {item.icon}
              </span>
              <span
                className="text-[10px] font-semibold truncate max-w-full px-0.5"
                style={{ color: on ? 'var(--p-primary)' : 'var(--p-on-surface-variant)' }}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
