import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookHeart, CalendarDays, ChevronLeft, ChevronRight, Lock, MessageSquareText, NotebookPen, Plus, Sparkles, Star, Trash2, Trophy, X } from 'lucide-react';
import { db } from '@/db/db';
import type { EntityRef, JournalEntry, JournalType } from '@/db/types';
import { deleteJournalEntry, saveJournalEntry, updatePrefs } from '@/db/repo';
import { DEFAULT_JOURNAL_PROMPTS } from '@/db/defaults';
import { act } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { RefChips, RefPicker, useRefTargets } from '@/components/refs';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { addDays, formatDate, localDate, startOfMonth, startOfWeek, WEEKDAY_SHORT } from '@/lib/time';

const WEEKLY_PROMPTS = ['What were my wins this week?', 'What was hard, and what did I learn from it?', 'What matters most next week?'];
const TYPE_LABEL: Record<JournalType, string> = { daily: 'Daily', weekly: 'Weekly reflection', memory: 'Memory', achievement: 'Achievement' };
const TYPE_ICON = { daily: NotebookPen, weekly: MessageSquareText, memory: BookHeart, achievement: Trophy };
const LINKABLE: EntityRef['type'][] = ['goal', 'objective', 'project', 'skillNode', 'subject'];

function useJournal() {
  return useLiveQuery(async () => {
    const [entries, prefs] = await Promise.all([db.journalEntries.toArray(), db.preferences.get('prefs')]);
    return { entries, prompts: prefs?.journalPrompts ?? DEFAULT_JOURNAL_PROMPTS };
  });
}

export function Journal() {
  const data = useJournal();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'today';
  const [editing, setEditing] = useState<{ open: boolean; entry?: JournalEntry; type?: JournalType; date?: string }>({ open: false });
  if (!data) return null;
  const setTab = (v: string) => {
    params.set('tab', v);
    params.delete('today');
    setParams(params, { replace: true });
  };
  const today = localDate();
  const weekStart = localDate(startOfWeek(new Date()));
  const daily = data.entries.find((e) => e.type === 'daily' && e.date === today);
  const weekly = data.entries.find((e) => e.type === 'weekly' && e.date === weekStart);
  const streak = (() => {
    const dates = new Set(data.entries.filter((e) => e.type === 'daily').map((e) => e.date));
    let n = 0;
    let d = dates.has(today) ? new Date() : addDays(new Date(), -1);
    while (dates.has(localDate(d))) {
      n++;
      d = addDays(d, -1);
    }
    return n;
  })();

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="10 · Journal"
        title="Journal"
        subtitle="Daily entries, weekly reflections, memories and achievements. Private to this device and never analysed for meaning."
        actions={
          <>
            <Button size="sm" onClick={() => setEditing({ open: true, type: 'memory', date: today })}><BookHeart /> Memory</Button>
            <Button size="sm" onClick={() => setEditing({ open: true, type: 'achievement', date: today })}><Trophy /> Achievement</Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="today"><NotebookPen /> Today</TabsTrigger>
          <TabsTrigger value="week"><MessageSquareText /> This week</TabsTrigger>
          <TabsTrigger value="browse"><CalendarDays /> Browse</TabsTrigger>
          <TabsTrigger value="moments"><Star /> Memories and achievements</TabsTrigger>
          <TabsTrigger value="prompts"><Sparkles /> Prompts</TabsTrigger>
        </TabsList>
        <TabsContent value="today">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            <Card>
              <CardHeader title={formatDate(today, { weekday: 'long', month: 'long', day: 'numeric' })} icon={NotebookPen} subtitle={daily ? 'Saved. Edit any time today or later.' : 'Answer what you like. Skip what you don’t.'} />
              <CardBody>
                <EntryForm key={daily?.id ?? `daily-${today}`} entry={daily} type="daily" date={today} prompts={data.prompts} />
              </CardBody>
            </Card>
            <div className="space-y-3">
              <Card>
                <CardBody className="space-y-1 text-[13px]">
                  <div className="font-display text-2xl font-semibold">{streak} day{streak === 1 ? '' : 's'}</div>
                  <div className="text-muted">current daily streak</div>
                  <div className="pt-1 text-[11px] text-faint">{data.entries.filter((e) => e.type === 'daily').length} daily entries in total. Missing a day is fine.</div>
                </CardBody>
              </Card>
              <Card>
                <CardBody className="flex gap-2 text-[12px] text-muted">
                  <Lock className="mt-0.5 size-3.5 shrink-0" /> Journal text stays on this device. Activity logs record only that an entry was saved, never what it says.
                </CardBody>
              </Card>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="week">
          <Card className="max-w-3xl">
            <CardHeader title={`Week of ${formatDate(weekStart, { month: 'long', day: 'numeric' })}`} icon={MessageSquareText} />
            <CardBody>
              <EntryForm key={weekly?.id ?? `weekly-${weekStart}`} entry={weekly} type="weekly" date={weekStart} prompts={WEEKLY_PROMPTS} />
            </CardBody>
          </Card>
        </TabsContent>
        <TabsContent value="browse"><Browse entries={data.entries} onOpen={(e) => setEditing({ open: true, entry: e })} onNew={(date) => setEditing({ open: true, type: 'daily', date })} /></TabsContent>
        <TabsContent value="moments"><Moments entries={data.entries} onOpen={(e) => setEditing({ open: true, entry: e })} onNew={(type) => setEditing({ open: true, type, date: today })} /></TabsContent>
        <TabsContent value="prompts"><PromptSettings prompts={data.prompts} /></TabsContent>
      </Tabs>
      <Dialog open={editing.open} onOpenChange={(o) => setEditing({ open: o })} title={editing.entry ? `${TYPE_LABEL[editing.entry.type]} · ${formatDate(editing.entry.date)}` : `New ${TYPE_LABEL[editing.type ?? 'daily'].toLowerCase()}`} wide>
        {editing.open && (
          <EntryForm
            entry={editing.entry ?? (editing.type === 'daily' ? data.entries.find((e) => e.type === 'daily' && e.date === editing.date) : undefined)}
            type={editing.entry?.type ?? editing.type ?? 'daily'}
            date={editing.entry?.date ?? editing.date ?? today}
            prompts={(editing.entry?.type ?? editing.type) === 'daily' ? data.prompts : (editing.entry?.type ?? editing.type) === 'weekly' ? WEEKLY_PROMPTS : []}
            editableDate
            onDone={() => setEditing({ open: false })}
          />
        )}
      </Dialog>
    </div>
  );
}

function EntryForm({ entry, type, date, prompts, editableDate, onDone }: { entry?: JournalEntry; type: JournalType; date: string; prompts: string[]; editableDate?: boolean; onDone?: () => void }) {
  const targets = useRefTargets();
  const [d, setD] = useState(() => {
    const answers = new Map((entry?.prompts ?? []).map((p) => [p.prompt, p.answer]));
    const promptList = [...new Set([...(entry?.prompts ?? []).map((p) => p.prompt), ...prompts])];
    return {
      date: entry?.date ?? date,
      title: entry?.title ?? '',
      body: entry?.body ?? '',
      prompts: promptList.map((p) => ({ prompt: p, answer: answers.get(p) ?? '' })),
      tags: entry?.tags ?? [],
      refs: entry?.refs ?? [],
    };
  });
  const [tag, setTag] = useState('');
  const [savedId, setSavedId] = useState(entry?.id);
  const usesTitle = type === 'memory' || type === 'achievement';
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const saved = await act(() => saveJournalEntry({ id: savedId, type, ...d, prompts: d.prompts.filter((p) => p.answer.trim()) }), 'Saved');
        if (saved) {
          setSavedId(saved.id);
          onDone?.();
        }
      }}
    >
      {(editableDate || usesTitle) && (
        <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
          {editableDate && <Field label="Date"><Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} /></Field>}
          {usesTitle && <Field label="Title"><Input value={d.title} placeholder={type === 'achievement' ? 'What did you achieve?' : 'What happened?'} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>}
        </div>
      )}
      {d.prompts.map((p, i) => (
        <Field key={p.prompt} label={p.prompt}>
          <Textarea rows={2} value={p.answer} onChange={(e) => setD({ ...d, prompts: d.prompts.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)) })} />
        </Field>
      ))}
      <Field label={d.prompts.length ? 'Anything else' : 'Entry'}>
        <Textarea rows={d.prompts.length ? 3 : 6} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} />
      </Field>
      <div className="flex flex-wrap items-center gap-1.5">
        {d.tags.map((t) => <Chip key={t} onClick={() => setD({ ...d, tags: d.tags.filter((x) => x !== t) })}>#{t} ×</Chip>)}
        <Input
          className="h-7 w-28 text-xs"
          placeholder="+ tag"
          value={tag}
          aria-label="Add tag"
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const t = tag.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
              if (t && !d.tags.includes(t)) setD({ ...d, tags: [...d.tags, t] });
              setTag('');
            }
          }}
        />
        <RefPicker targets={targets} types={LINKABLE} exclude={d.refs} onPick={(r) => setD({ ...d, refs: [...d.refs, r] })} />
      </div>
      <RefChips refs={d.refs} targets={targets} onRemove={(r) => setD({ ...d, refs: d.refs.filter((x) => !(x.type === r.type && x.id === r.id)) })} />
      <div className="flex justify-between gap-2">
        {savedId ? (
          <Button size="sm" variant="ghost" onClick={async () => { if (await confirmAction({ title: 'Delete this entry?', body: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) { await act(() => deleteJournalEntry(savedId), 'Entry deleted'); onDone?.(); } }}>
            <Trash2 /> Delete
          </Button>
        ) : <span />}
        <Button variant="primary" type="submit">Save</Button>
      </div>
    </form>
  );
}

function Browse({ entries, onOpen, onNew }: { entries: JournalEntry[]; onOpen: (e: JournalEntry) => void; onNew: (date: string) => void }) {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [day, setDay] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const byDate = useMemo(() => {
    const m = new Map<string, JournalEntry[]>();
    for (const e of entries) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [entries]);
  const tags = [...new Set(entries.flatMap((e) => e.tags))].sort();
  const start = startOfWeek(month);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const filtered = entries
    .filter((e) => (!day || e.date === day) && (!tag || e.tags.includes(tag)) && (!q.trim() || `${e.title} ${e.body} ${e.prompts.map((p) => p.answer).join(' ')}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  const today = localDate();
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <Card>
        <CardBody>
          <div className="mb-2 flex items-center justify-between">
            <Button size="iconSm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft /></Button>
            <span className="font-medium">{formatDate(month, { month: 'long', year: 'numeric' })}</span>
            <Button size="iconSm" variant="ghost" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight /></Button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
            {Array.from({ length: 7 }, (_, i) => <div key={i} className="text-faint">{WEEKDAY_SHORT[(start.getDay() + i) % 7].slice(0, 2)}</div>)}
            {cells.map((c) => {
              const ds = localDate(c);
              const es = byDate.get(ds) ?? [];
              const inMonth = c.getMonth() === month.getMonth();
              return (
                <button
                  key={ds}
                  onClick={() => setDay(day === ds ? null : ds)}
                  className={cn('relative aspect-square rounded-lg text-[12px] transition-colors hover:bg-surface-2', !inMonth && 'text-faint/50', ds === today && 'ring-1 ring-accent/60', day === ds && 'bg-accent/20 text-text')}
                  aria-label={`${formatDate(ds)}${es.length ? `, ${es.length} entries` : ''}`}
                >
                  {c.getDate()}
                  {es.length > 0 && (
                    <span className="absolute bottom-1 left-1/2 flex -translate-x-1/2 gap-0.5">
                      {es.slice(0, 3).map((e) => <span key={e.id} className={cn('size-1 rounded-full', e.type === 'achievement' ? 'bg-warning' : e.type === 'memory' ? 'bg-violet' : 'bg-accent')} />)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-muted">
            <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-accent" /> daily/weekly</span>
            <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-violet" /> memory</span>
            <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-warning" /> achievement</span>
          </div>
          {tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {tags.map((t) => <Chip key={t} active={tag === t} onClick={() => setTag(tag === t ? null : t)}>#{t}</Chip>)}
            </div>
          )}
        </CardBody>
      </Card>
      <div className="min-w-0 space-y-2">
        <div className="flex gap-2">
          <Input placeholder="Search entries" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search entries" />
          {day && <Button size="sm" onClick={() => onNew(day)}><Plus /> Entry for {formatDate(day)}</Button>}
        </div>
        {(day || tag) && (
          <div className="flex gap-1.5 text-[12px] text-muted">
            Showing {day && formatDate(day)} {tag && `#${tag}`}
            <button className="text-accent" onClick={() => { setDay(null); setTag(null); }}>Clear</button>
          </div>
        )}
        {filtered.length === 0 && <EmptyState compact icon={NotebookPen} title="No entries">{day ? 'Nothing written on this day.' : 'Write today’s entry to start.'}</EmptyState>}
        {filtered.map((e) => <EntryCard key={e.id} e={e} onOpen={() => onOpen(e)} />)}
      </div>
    </div>
  );
}

function EntryCard({ e, onOpen }: { e: JournalEntry; onOpen: () => void }) {
  const Icon = TYPE_ICON[e.type];
  const text = [e.title, ...e.prompts.map((p) => p.answer), e.body].filter((x) => x.trim()).join(' · ');
  return (
    <button onClick={onOpen} className="block w-full rounded-xl border border-line bg-surface p-3 text-left hover:border-line-2">
      <div className="flex items-center gap-2 text-[12px]">
        <Icon className="size-3.5 text-muted" />
        <span className="text-faint">{formatDate(e.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
        <Badge tone={e.type === 'achievement' ? 'warning' : e.type === 'memory' ? 'violet' : 'neutral'}>{TYPE_LABEL[e.type]}</Badge>
        {e.tags.map((t) => <span key={t} className="text-faint">#{t}</span>)}
      </div>
      <div className="mt-1 line-clamp-3 text-[13px]">{text}</div>
    </button>
  );
}

function Moments({ entries, onOpen, onNew }: { entries: JournalEntry[]; onOpen: (e: JournalEntry) => void; onNew: (t: JournalType) => void }) {
  const list = entries.filter((e) => e.type === 'memory' || e.type === 'achievement').sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onNew('achievement')}><Trophy /> Achievement</Button>
        <Button size="sm" onClick={() => onNew('memory')}><BookHeart /> Memory</Button>
      </div>
      {list.length === 0 && <EmptyState compact icon={Star} title="Nothing saved yet">Keep the moments worth remembering, big or small.</EmptyState>}
      <div className="grid gap-2 md:grid-cols-2">{list.map((e) => <EntryCard key={e.id} e={e} onOpen={() => onOpen(e)} />)}</div>
    </div>
  );
}

function PromptSettings({ prompts }: { prompts: string[] }) {
  const [list, setList] = useState(prompts);
  const [text, setText] = useState('');
  return (
    <Card className="max-w-2xl">
      <CardHeader title="Daily prompts" icon={Sparkles} subtitle="Shown on each day’s entry. Past entries keep the prompts they were written with." />
      <CardBody className="space-y-2">
        {list.map((p, i) => (
          <div key={i} className="flex gap-1.5">
            <Input className="h-8" value={p} aria-label={`Prompt ${i + 1}`} onChange={(e) => setList(list.map((x, j) => (j === i ? e.target.value : x)))} />
            <Button size="iconSm" variant="ghost" aria-label="Remove prompt" onClick={() => setList(list.filter((_, j) => j !== i))}><X /></Button>
          </div>
        ))}
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { setList([...list, text.trim()]); setText(''); } }}>
          <Input className="h-8" placeholder="New prompt, e.g. What am I grateful for?" value={text} onChange={(e) => setText(e.target.value)} aria-label="New prompt" />
          <Button size="sm" type="submit" disabled={!text.trim()}><Plus /> Add</Button>
        </form>
        <div className="flex gap-2 pt-1">
          <Button variant="primary" onClick={() => void act(() => updatePrefs({ journalPrompts: list.map((x) => x.trim()).filter(Boolean) }), 'Prompts saved')}>Save prompts</Button>
          <Button variant="ghost" onClick={() => setList([...DEFAULT_JOURNAL_PROMPTS])}>Restore defaults</Button>
        </div>
      </CardBody>
    </Card>
  );
}
