import { useId } from 'react';
import { cn } from '@/lib/utils';

/** Original GODSPEED mark: a split lightning bolt inside a soft-cornered frame. */
export function LogoMark({ className, size = 32 }: { className?: string; size?: number }) {
  const uid = useId().replace(/:/g, '');
  const bolt = `gs-bolt-${uid}`;
  const glow = `gs-glow-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={cn('shrink-0', className)} aria-hidden>
      <defs>
        <linearGradient id={bolt} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#B7D6FF" />
          <stop offset="1" stopColor="var(--accent, #69AAFF)" />
        </linearGradient>
        <filter id={glow} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B111B" stroke="#22324A" strokeWidth="1.5" />
      <path d="M36.5 9 L18.5 35.5 H29.5 L25.5 55 L45.5 26 H34 Z" fill={`url(#${bolt})`} filter={`url(#${glow})`} />
      <path d="M29.5 35.5 L34 26" stroke="#090C12" strokeWidth="1.6" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

export function Wordmark({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark size={34} />
      {!collapsed && (
        <div className="leading-none">
          <div className="font-display text-[15px] font-bold tracking-[0.16em]">GODSPEED</div>
          <div className="mt-1 text-[10px] font-semibold tracking-[0.3em] text-accent">OS</div>
        </div>
      )}
    </div>
  );
}
