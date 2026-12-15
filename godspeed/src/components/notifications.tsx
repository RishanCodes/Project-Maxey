import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { BellOff, CheckCheck, Workflow, Brain } from 'lucide-react';
import { db } from '@/db/db';
import { Button, EmptyState } from './ui';
import { relative } from '@/lib/time';
import { cn } from '@/lib/utils';

export function NotificationsPanel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const items = useLiveQuery(() => db.notifications.orderBy('at').reverse().limit(30).toArray(), []) ?? [];
  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [onClose]);
  const markAll = async () => {
    const unread = await db.notifications.filter((n) => !n.read).toArray();
    await db.notifications.bulkUpdate(unread.map((n) => ({ key: n.id, changes: { read: true } })));
  };
  return (
    <div ref={ref} className="fixed inset-x-3 top-16 z-50 rounded-2xl border border-line bg-[#0e141f] shadow-2xl animate-rise sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="font-display font-semibold">Notifications</div>
        <Button variant="ghost" size="sm" onClick={markAll}>
          <CheckCheck /> Mark all read
        </Button>
      </div>
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {items.length === 0 ? (
          <EmptyState compact icon={BellOff} title="All quiet">
            Automations and GODSPEED Core post here. Nothing is sent outside this device.
          </EmptyState>
        ) : (
          items.map((n) => (
            <button
              key={n.id}
              onClick={async () => {
                await db.notifications.update(n.id, { read: true });
                onClose();
                navigate(n.source === 'automation' ? '/automation' : '/core');
              }}
              className={cn('flex w-full gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-surface-2', !n.read && 'bg-accent-soft/40')}
            >
              {n.source === 'automation' ? <Workflow className="mt-0.5 size-4 shrink-0 text-accent" /> : <Brain className="mt-0.5 size-4 shrink-0 text-accent" />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {n.title}
                  {!n.read && <span className="size-1.5 rounded-full bg-accent" />}
                </div>
                <div className="text-xs text-muted">{n.body}</div>
                <div className="mt-0.5 text-[11px] text-faint">{relative(n.at)}</div>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
