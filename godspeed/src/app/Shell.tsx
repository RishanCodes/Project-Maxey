import { Suspense } from 'react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronsLeft, ChevronsRight, Grid2x2, Plus, Search, Zap, X, Timer, Square, FlaskConical } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { NAV } from './nav';
import { useUI, act } from './store';
import { Wordmark, LogoMark } from '@/components/logo';
import { Button, Kbd } from '@/components/ui';
import { cn } from '@/lib/utils';
import { db, currentWorkspace } from '@/db/db';
import { CommandPalette } from '@/components/command-palette';
import { QuickCapture } from '@/components/quick-capture';
import { TaskEditor, CompleteTaskDialog } from '@/components/task-editor';
import { NotificationsPanel } from '@/components/notifications';
import { EnergyPicker } from '@/components/energy';
import { logTime } from '@/db/repo';
import { ConfirmHost } from '@/components/confirm';
import { minutesBetween } from '@/lib/time';

export function Shell() {
  const { sidebarCollapsed, toggleSidebar, setPalette, setCapture, moreOpen, setMore } = useUI();
  const location = useLocation();
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);
  const unread = useLiveQuery(() => db.notifications.filter((n) => !n.read).count(), []) ?? 0;
  const pendingApprovals = useLiveQuery(() => db.automationExecutions.where('status').equals('pending_approval').count(), []) ?? 0;
  const pendingRecs = useLiveQuery(() => db.recommendations.where('status').equals('pending').filter((r) => r.type !== 'next_action' && r.type !== 'rest').count(), []) ?? 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setCapture(true);
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPalette, setCapture, toggleSidebar]);

  useEffect(() => setMore(false), [location.pathname, setMore]);

  const current = NAV.find((n) => (n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to)));
  const example = currentWorkspace() === 'example';

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-[#0a0f18]/90 backdrop-blur-xl transition-[width] duration-200 lg:flex', sidebarCollapsed ? 'w-[72px]' : 'w-[248px]')}>
        <div className={cn('flex h-16 items-center border-b border-line', sidebarCollapsed ? 'justify-center' : 'px-5')}>
          <button onClick={() => navigate('/')} aria-label="GODSPEED OS home">
            <Wordmark collapsed={sidebarCollapsed} />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Modules">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              title={sidebarCollapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'group relative mb-0.5 flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors',
                  isActive ? 'bg-accent-soft text-text' : 'text-muted hover:bg-surface-2 hover:text-text',
                  sidebarCollapsed && 'justify-center px-0',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-accent shadow-[0_0_10px_var(--color-accent)]" />}
                  <item.icon className={cn('size-[18px] shrink-0', isActive ? 'text-accent' : 'text-faint group-hover:text-muted')} />
                  {!sidebarCollapsed && (
                    <>
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.to === '/core' && pendingRecs > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-bold text-[#06101f]">{pendingRecs}</span>}
                      {item.to === '/automation' && pendingApprovals > 0 && <span className="rounded-full bg-warning px-1.5 text-[10px] font-bold text-[#1a1000]">{pendingApprovals}</span>}
                      {!(item.to === '/core' && pendingRecs) && !(item.to === '/automation' && pendingApprovals) && <span className="font-mono text-[10px] text-faint opacity-0 transition-opacity group-hover:opacity-100">{item.number}</span>}
                    </>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          {!sidebarCollapsed && <p className="mb-2 px-2 text-[11px] leading-snug text-faint">Your life. Your system. Your direction.</p>}
          <Button variant="ghost" size="sm" className={cn('w-full', sidebarCollapsed ? 'justify-center px-0' : 'justify-start')} onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {sidebarCollapsed ? <ChevronsRight /> : <ChevronsLeft />}
            {!sidebarCollapsed && 'Collapse'}
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-[#090c12]/80 px-3 backdrop-blur-xl sm:h-16 sm:gap-3 sm:px-6">
          <button className="lg:hidden" onClick={() => navigate('/')} aria-label="Home">
            <LogoMark size={30} />
          </button>
          <div className="min-w-0 flex-1 lg:hidden">
            <div className="truncate font-display text-[15px] font-semibold">{current?.label ?? 'GODSPEED OS'}</div>
          </div>
          <button
            onClick={() => setPalette(true)}
            className="hidden h-10 max-w-md flex-1 items-center gap-2 rounded-xl border border-line bg-[#0b1019] px-3 text-sm text-faint transition-colors hover:border-line-2 hover:text-muted lg:flex"
          >
            <Search className="size-4" />
            <span className="flex-1 text-left">Search or run a command…</span>
            <Kbd>⌘K</Kbd>
          </button>
          <div className="hidden flex-1 lg:block" />
          {example && (
            <span className="hidden items-center gap-1 rounded-lg border border-violet/30 bg-violet/10 px-2 py-1 text-xs font-semibold text-violet sm:inline-flex" title="You're viewing the isolated example workspace">
              <FlaskConical className="size-3.5" /> Example data
            </span>
          )}
          <TimerBadge />
          <EnergyPicker />
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setPalette(true)} aria-label="Search">
            <Search />
          </Button>
          <div className="relative">
            <Button variant="ghost" size="icon" onClick={() => setNotifOpen((o) => !o)} aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`}>
              <Bell />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" />}
            </Button>
            {notifOpen && <NotificationsPanel onClose={() => setNotifOpen(false)} />}
          </div>
          <Button variant="primary" size="sm" className="hidden sm:inline-flex" onClick={() => setCapture(true)}>
            <Plus /> Capture <span className="ml-1 hidden rounded bg-black/15 px-1 font-mono text-[10px] xl:inline">⌘J</span>
          </Button>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 overflow-x-clip px-3 pb-28 pt-4 sm:px-6 sm:pt-6 lg:pb-10">
          <Suspense fallback={<div className="p-8 text-sm text-muted">Loading…</div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-[#0a0f18] pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden" aria-label="Primary">
        <div className="grid h-16 grid-cols-5 items-center">
          {[NAV[0], NAV[2]].map((item) => (
            <MobileTab key={item.to} to={item.to} label={item.to === '/' ? 'Command' : item.label} icon={item.icon} />
          ))}
          <div className="flex justify-center">
            <button onClick={() => setCapture(true)} className="flex size-12 -translate-y-3 items-center justify-center rounded-2xl bg-accent text-[#06101f] shadow-[0_8px_24px_-6px_var(--color-accent)] active:scale-95" aria-label="Quick capture">
              <Plus className="size-6" />
            </button>
          </div>
          <MobileTab to="/core" label="Core" icon={NAV[1].icon} badge={pendingRecs} />
          <button onClick={() => setMore(true)} className={cn('flex flex-col items-center gap-1 text-[11px] font-medium', moreOpen ? 'text-accent' : 'text-muted')}>
            <Grid2x2 className="size-5" />
            More
          </button>
        </div>
      </nav>

      {/* Mobile module menu */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-label="All modules">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" onClick={() => setMore(false)} />
          <div className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-3xl border-t border-line bg-[#0d131d] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] animate-rise">
            <div className="mb-3 flex items-center justify-between">
              <div className="font-display font-semibold">All modules</div>
              <Button variant="ghost" size="iconSm" onClick={() => setMore(false)} aria-label="Close">
                <X />
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {NAV.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => cn('flex flex-col items-center gap-2 rounded-2xl border p-3 text-center text-xs font-medium', isActive ? 'border-accent/40 bg-accent-soft text-text' : 'border-line bg-surface text-muted')}>
                  <item.icon className="size-5 text-accent" />
                  <span className="leading-tight">{item.label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}

      <CommandPalette />
      <QuickCapture />
      <TaskEditor />
      <CompleteTaskDialog />
      <ConfirmHost />
      <Toasts />
    </div>
  );
}

function MobileTab({ to, label, icon: Icon, badge }: { to: string; label: string; icon: typeof Zap; badge?: number }) {
  return (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => cn('relative flex flex-col items-center gap-1 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted')}>
      <Icon className="size-5" />
      {label}
      {!!badge && <span className="absolute -top-1 right-[calc(50%-18px)] rounded-full bg-accent px-1 text-[9px] font-bold text-[#06101f]">{badge}</span>}
    </NavLink>
  );
}

function TimerBadge() {
  const { timer, setTimer } = useUI();
  const task = useLiveQuery(() => (timer ? db.tasks.get(timer.taskId) : undefined), [timer?.taskId]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [timer]);
  if (!timer) return null;
  const secs = Math.floor((Date.now() - new Date(timer.start).getTime()) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const stop = async () => {
    const end = new Date();
    const minutes = Math.max(1, minutesBetween(timer.start, end));
    setTimer(null);
    if (task) await act(() => logTime(task.id, { start: timer.start, end: end.toISOString(), minutes }), `Logged ${minutes} min on “${task.title}”`);
  };
  return (
    <div className="flex items-center gap-1.5 rounded-xl border border-accent/40 bg-accent-soft py-1 pl-2.5 pr-1 text-xs">
      <Timer className="size-3.5 text-accent" />
      <span className="hidden max-w-[140px] truncate text-muted sm:inline">{task?.title ?? 'Timer'}</span>
      <span className="font-mono font-semibold tabular-nums">
        {mm}:{ss}
      </span>
      <Button variant="ghost" size="iconSm" onClick={stop} aria-label="Stop timer and log time">
        <Square className="size-3.5" />
      </Button>
    </div>
  );
}

function Toasts() {
  const { toasts, dismiss } = useUI();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-3 lg:bottom-6 lg:right-6 lg:left-auto lg:items-end" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cn('pointer-events-auto w-full max-w-sm rounded-xl border bg-[#101826]/95 px-4 py-3 shadow-2xl backdrop-blur animate-rise', t.tone === 'error' ? 'border-danger/40' : t.tone === 'success' ? 'border-success/35' : 'border-line')}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{t.title}</div>
              {t.body && <div className="mt-0.5 whitespace-pre-line text-xs text-muted">{t.body}</div>}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-faint hover:text-text" aria-label="Dismiss">
              <X className="size-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
