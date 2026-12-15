import { useState } from 'react';
import { BatteryFull, BatteryLow, BatteryMedium, Battery } from 'lucide-react';
import { usePrefs } from '@/hooks/data';
import { updatePrefs } from '@/db/repo';
import { localDate } from '@/lib/time';
import { cn } from '@/lib/utils';

const LABELS = ['', 'Drained', 'Low', 'Okay', 'Good', 'Fresh'];

/** Today's self-reported energy. Used by the Context, Priority and Decision engines. */
export function EnergyPicker() {
  const prefs = usePrefs();
  const [open, setOpen] = useState(false);
  const today = localDate();
  const level = prefs?.energy?.date === today ? prefs.energy.level : null;
  const Icon = level == null ? Battery : level >= 4 ? BatteryFull : level === 3 ? BatteryMedium : BatteryLow;
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className={cn('flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors', level == null ? 'border-dashed border-line-2 text-faint hover:text-muted' : 'border-line text-muted hover:text-text')} aria-label="Report your energy">
        <Icon className={cn('size-4', level != null && level <= 2 ? 'text-warning' : 'text-accent')} />
        <span className="hidden sm:inline">{level == null ? 'Energy?' : LABELS[level]}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-56 rounded-2xl border border-line bg-[#0e141f] p-3 shadow-2xl animate-rise">
          <div className="mb-2 text-xs text-muted">How’s your energy right now?</div>
          <div className="grid grid-cols-5 gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                onClick={async () => {
                  await updatePrefs({ energy: { date: today, level: n as 1 | 2 | 3 | 4 | 5 } });
                  setOpen(false);
                }}
                className={cn('flex h-10 flex-col items-center justify-center rounded-lg border text-sm font-semibold', level === n ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:border-line-2')}
                aria-label={LABELS[n]}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-faint">
            <span>Drained</span>
            <span>Fresh</span>
          </div>
        </div>
      )}
    </div>
  );
}
