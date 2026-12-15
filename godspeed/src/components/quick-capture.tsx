import { useEffect, useRef, useState } from 'react';
import { Lightbulb, CheckSquare, FileText } from 'lucide-react';
import { useUI, act } from '@/app/store';
import { Button, Dialog, Segmented, Textarea, Badge } from './ui';
import { createNote, createTask, parseQuickCapture } from '@/db/repo';
import { formatDate } from '@/lib/time';

type Mode = 'task' | 'idea' | 'note';

export function QuickCapture() {
  const { captureOpen, setCapture } = useUI();
  return <Dialog open={captureOpen} onOpenChange={setCapture} title="Quick capture" description="Capture now, organise later.">{captureOpen && <CaptureForm onDone={() => setCapture(false)} />}</Dialog>;
}

export function CaptureForm({ onDone, compact }: { onDone?: () => void; compact?: boolean }) {
  const [mode, setMode] = useState<Mode>('task');
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!compact) ref.current?.focus();
  }, [compact]);
  const parsed = mode === 'task' && text.trim() ? parseQuickCapture(text) : null;

  const save = async () => {
    const value = text.trim();
    if (!value) return;
    let ok: unknown;
    if (mode === 'task') ok = await act(() => createTask(parseQuickCapture(value)), 'Captured to your task inbox');
    else {
      const [first, ...rest] = value.split('\n');
      ok = await act(() => createNote({ title: first.slice(0, 120), body: rest.join('\n'), type: mode === 'idea' ? 'idea' : 'note', folder: mode === 'idea' ? 'Inbox' : '' }), mode === 'idea' ? 'Idea saved to your inbox' : 'Note saved');
    }
    if (ok) {
      setText('');
      onDone?.();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Segmented<Mode>
        value={mode}
        onChange={setMode}
        size="sm"
        options={[
          { value: 'task', label: <span className="flex items-center gap-1.5"><CheckSquare className="size-3.5" />Task</span> },
          { value: 'idea', label: <span className="flex items-center gap-1.5"><Lightbulb className="size-3.5" />Idea</span> },
          { value: 'note', label: <span className="flex items-center gap-1.5"><FileText className="size-3.5" />Note</span> },
        ]}
      />
      <Textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={mode === 'task' ? 'e.g. Finish lab report !4 ~45m #chemistry @tomorrow' : mode === 'idea' ? 'What’s the idea?' : 'Title on the first line, details below'}
        className={compact ? 'min-h-[64px]' : 'min-h-[96px]'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (mode === 'task' && !e.shiftKey))) {
            e.preventDefault();
            void save();
          }
        }}
        aria-label="Capture text"
      />
      {parsed && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span className="font-medium text-text">{parsed.title || '…'}</span>
          {parsed.importance && <Badge tone="accent">Importance {parsed.importance}</Badge>}
          {parsed.estimateMinutes && <Badge>~{parsed.estimateMinutes} min</Badge>}
          {parsed.deadline && <Badge tone="warning">Due {formatDate(parsed.deadline)}</Badge>}
          {parsed.tags?.map((t) => <Badge key={t}>#{t}</Badge>)}
          {!parsed.deadline && <span className="text-faint">→ Inbox</span>}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="hidden text-xs text-faint sm:block">{mode === 'task' ? '!1–!5 importance · ~30m estimate · #tag · @today / @tomorrow / @2026-12-20' : '⌘/Ctrl + Enter to save'}</p>
        <Button variant="primary" onClick={save} disabled={!text.trim()} className="ml-auto">
          Save
        </Button>
      </div>
    </div>
  );
}
