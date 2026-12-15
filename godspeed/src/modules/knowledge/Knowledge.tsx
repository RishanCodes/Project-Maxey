import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, ArrowLeft, BookMarked, Eye, FileText, Folder, Hash, Inbox, Library, Lightbulb, Link2, ListTodo, Pencil, Pin, PinOff, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { db } from '@/db/db';
import type { Note, NoteType } from '@/db/types';
import { createNote, createTask, deleteNote, updateNote } from '@/db/repo';
import { act } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { RefChips, RefPicker, useRefTargets } from '@/components/refs';
import { Badge, Button, Card, CardBody, CardHeader, Chip, EmptyState, Input, PageHeader, Select, Textarea } from '@/components/ui';
import { keywords, plainText, renderMarkdown } from '@/lib/markdown';
import { cn } from '@/lib/utils';
import { relative } from '@/lib/time';

type View = { kind: 'all' } | { kind: 'pinned' } | { kind: 'type'; type: NoteType } | { kind: 'folder'; folder: string } | { kind: 'tag'; tag: string } | { kind: 'archived' };

function useKnowledge() {
  return useLiveQuery(async () => {
    const [notes, links] = await Promise.all([db.notes.toArray(), db.noteLinks.toArray()]);
    return { notes, links };
  });
}
type Data = NonNullable<ReturnType<typeof useKnowledge>>;

/** Full-text search over title, body, tags, folder and URL. Title matches rank highest. */
export function searchNotes(notes: Note[], query: string): { note: Note; score: number }[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return notes.map((note) => ({ note, score: 0 }));
  const out: { note: Note; score: number }[] = [];
  for (const note of notes) {
    const title = note.title.toLowerCase();
    const body = note.body.toLowerCase();
    const meta = `${note.tags.join(' ')} ${note.folder} ${note.url}`.toLowerCase();
    let score = 0;
    let all = true;
    for (const t of terms) {
      const s = (title.includes(t) ? 10 : 0) + (meta.includes(t) ? 4 : 0) + Math.min(5, body.split(t).length - 1);
      if (!s) all = false;
      score += s;
    }
    if (all) out.push({ note, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Related notes from explicit links, shared tags, shared record links, folder and keyword overlap. */
export function relatedNotes(note: Note, data: Data, limit = 6): { note: Note; reasons: string[]; score: number }[] {
  const linked = new Set(data.links.filter((l) => l.fromId === note.id || l.toId === note.id).flatMap((l) => [l.fromId, l.toId]));
  const kw = new Set(keywords(`${note.title} ${note.body}`));
  const refKeys = new Set(note.refs.map((r) => `${r.type}:${r.id}`));
  const out: { note: Note; reasons: string[]; score: number }[] = [];
  for (const other of data.notes) {
    if (other.id === note.id || other.archived) continue;
    const reasons: string[] = [];
    let score = 0;
    if (linked.has(other.id)) {
      score += 6;
      reasons.push('linked');
    }
    const tags = other.tags.filter((t) => note.tags.includes(t));
    if (tags.length) {
      score += tags.length * 3;
      reasons.push(`tags: ${tags.join(', ')}`);
    }
    const refs = other.refs.filter((r) => refKeys.has(`${r.type}:${r.id}`)).length;
    if (refs) {
      score += refs * 3;
      reasons.push('same linked record');
    }
    if (note.folder && other.folder === note.folder) {
      score += 1;
      reasons.push('same folder');
    }
    const okw = new Set(keywords(`${other.title} ${other.body}`));
    const shared = [...kw].filter((w) => okw.has(w));
    const union = new Set([...kw, ...okw]).size || 1;
    const jac = shared.length / union;
    if (shared.length >= 2 && jac > 0.05) {
      score += jac * 12;
      reasons.push(`shared words: ${shared.slice(0, 3).join(', ')}`);
    }
    if (score >= 1.5) out.push({ note: other, reasons, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function Knowledge() {
  const data = useKnowledge();
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>(() => (params.get('view') === 'ideas' ? { kind: 'type', type: 'idea' } : { kind: 'all' }));
  const creating = useRef(false);

  useEffect(() => {
    if (params.get('new') && !creating.current) {
      creating.current = true;
      const title = params.get('title') || 'Untitled note';
      const type = (params.get('type') as NoteType) || 'note';
      params.delete('new');
      params.delete('title');
      params.delete('type');
      setParams(params, { replace: true });
      void act(() => createNote({ title, type })).then((n) => {
        creating.current = false;
        if (n) navigate(`/knowledge/${n.id}?edit=1`, { replace: true });
      });
    }
  }, [params, setParams, navigate]);

  const folders = useMemo(() => [...new Set((data?.notes ?? []).filter((n) => !n.archived && n.folder).map((n) => n.folder))].sort(), [data]);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of data?.notes ?? []) if (!n.archived) for (const t of n.tags) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  if (!data) return null;
  const current = id ? data.notes.find((n) => n.id === id) : undefined;
  const scoped = data.notes.filter((n) => {
    if (view.kind === 'archived') return n.archived;
    if (n.archived) return false;
    if (view.kind === 'pinned') return n.pinned;
    if (view.kind === 'type') return n.type === view.type;
    if (view.kind === 'folder') return n.folder === view.folder || n.folder.startsWith(`${view.folder}/`);
    if (view.kind === 'tag') return n.tags.includes(view.tag);
    return true;
  });
  const results = q.trim() ? searchNotes(scoped, q).map((r) => r.note) : scoped.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  const ideas = data.notes.filter((n) => n.type === 'idea' && !n.archived).length;
  const newNote = async (type: NoteType = 'note') => {
    const n = await act(() => createNote({ title: type === 'idea' ? 'New idea' : type === 'resource' ? 'New resource' : 'Untitled note', type, folder: view.kind === 'folder' ? view.folder : '', tags: view.kind === 'tag' ? [view.tag] : [] }));
    if (n) navigate(`/knowledge/${n.id}?edit=1`);
  };
  const isView = (v: View) => JSON.stringify(v) === JSON.stringify(view);

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="09 · Knowledge"
        title="Knowledge"
        subtitle="Markdown notes with [[wiki links]], backlinks, folders, tags, resources and an idea inbox."
        actions={
          <>
            <Button size="sm" onClick={() => void newNote('idea')}><Lightbulb /> Idea</Button>
            <Button variant="primary" size="sm" onClick={() => void newNote('note')}><Plus /> Note</Button>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[220px_300px_minmax(0,1fr)]">
        <aside className={cn('min-w-0 space-y-4', current && 'hidden lg:block')}>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
            <Input className="pl-8" placeholder="Search all notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
          </div>
          <nav className="space-y-0.5 text-[13px]">
            {[
              { v: { kind: 'all' } as View, label: 'All notes', icon: FileText, n: data.notes.filter((x) => !x.archived).length },
              { v: { kind: 'pinned' } as View, label: 'Pinned', icon: Pin, n: data.notes.filter((x) => x.pinned && !x.archived).length },
              { v: { kind: 'type', type: 'idea' } as View, label: 'Idea inbox', icon: Inbox, n: ideas },
              { v: { kind: 'type', type: 'resource' } as View, label: 'Resource library', icon: Library, n: data.notes.filter((x) => x.type === 'resource' && !x.archived).length },
              { v: { kind: 'archived' } as View, label: 'Archived', icon: Archive, n: data.notes.filter((x) => x.archived).length },
            ].map((x) => (
              <button key={x.label} onClick={() => setView(x.v)} className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2', isView(x.v) && 'bg-surface-2 text-text')}>
                <x.icon className="size-3.5 text-muted" /> <span className="flex-1">{x.label}</span> <span className="text-[11px] text-faint">{x.n}</span>
              </button>
            ))}
          </nav>
          {folders.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wider text-faint uppercase">Folders</div>
              {folders.map((f) => (
                <button key={f} onClick={() => setView({ kind: 'folder', folder: f })} className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] hover:bg-surface-2', isView({ kind: 'folder', folder: f }) && 'bg-surface-2')} style={{ paddingLeft: 8 + (f.split('/').length - 1) * 12 }}>
                  <Folder className="size-3.5 text-muted" /> {f.split('/').pop()}
                </button>
              ))}
            </div>
          )}
          {tags.length > 0 && (
            <div>
              <div className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-faint uppercase">Tags</div>
              <div className="flex flex-wrap gap-1 px-1">
                {tags.map(([t, n]) => <Chip key={t} active={isView({ kind: 'tag', tag: t })} onClick={() => setView(isView({ kind: 'tag', tag: t }) ? { kind: 'all' } : { kind: 'tag', tag: t })}>#{t} <span className="text-faint">{n}</span></Chip>)}
              </div>
            </div>
          )}
        </aside>
        <div className={cn('min-w-0 space-y-1.5', current && 'hidden lg:block')}>
          {results.length === 0 && (
            <EmptyState compact icon={view.kind === 'type' && view.type === 'idea' ? Lightbulb : FileText} title={q ? 'No matches' : 'Nothing here yet'}>
              {q ? 'Try fewer or different words.' : view.kind === 'type' && view.type === 'idea' ? 'Capture ideas quickly and decide later whether they become notes or tasks.' : 'Create a note to start.'}
            </EmptyState>
          )}
          {results.map((n) => (
            <button key={n.id} onClick={() => navigate(`/knowledge/${n.id}`)} className={cn('block w-full rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-line-2', current?.id === n.id && 'border-accent/50 bg-accent/5')}>
              <div className="flex items-center gap-1.5">
                {n.type === 'idea' ? <Lightbulb className="size-3.5 shrink-0 text-warning" /> : n.type === 'resource' ? <BookMarked className="size-3.5 shrink-0 text-violet" /> : <FileText className="size-3.5 shrink-0 text-muted" />}
                <span className="truncate text-[13px] font-medium">{n.title}</span>
                {n.pinned && <Pin className="ml-auto size-3 shrink-0 text-accent" />}
              </div>
              <div className="mt-1 line-clamp-2 text-[12px] text-muted">{plainText(n.body) || 'Empty'}</div>
              <div className="mt-1 flex flex-wrap gap-x-2 text-[10px] text-faint">
                {n.folder && <span>{n.folder}</span>}
                {n.tags.slice(0, 3).map((t) => <span key={t}>#{t}</span>)}
                <span className="ml-auto">{relative(n.updatedAt)}</span>
              </div>
            </button>
          ))}
        </div>
        <div className="min-w-0">
          {current ? (
            <NoteEditor key={current.id} note={current} data={data} onBack={() => navigate('/knowledge')} />
          ) : id ? (
            <EmptyState icon={FileText} title="Note not found">It may have been deleted.</EmptyState>
          ) : (
            <Card className="hidden lg:block">
              <CardHeader title="How notes connect" icon={Link2} />
              <CardBody className="space-y-2 text-[13px] text-muted">
                <p>Write <code className="text-text">[[Another note]]</code> to link notes. The other note lists this one under backlinks.</p>
                <p>Link a note to a goal, project, subject, skill or task so it appears in those modules too.</p>
                <p>Related notes are found by links, shared tags, shared records and shared words. Nothing leaves your device.</p>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function NoteEditor({ note, data, onBack }: { note: Note; data: Data; onBack: () => void }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const targets = useRefTargets();
  const [editing, setEditing] = useState(params.get('edit') === '1' || !note.body);
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [tagText, setTagText] = useState('');
  const [saved, setSaved] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (params.get('edit')) {
      params.delete('edit');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  // Autosave the body and title shortly after typing stops.
  const schedule = (patch: Partial<Note>) => {
    setSaved(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await act(() => updateNote(note.id, patch));
      setSaved(true);
    }, 600);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const flush = async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      if (title.trim()) await act(() => updateNote(note.id, { title, body }));
      setSaved(true);
    }
  };

  const titleToId = useMemo(() => new Map(data.notes.map((n) => [n.title.toLowerCase(), n.id])), [data.notes]);
  const html = useMemo(() => renderMarkdown(body, titleToId), [body, titleToId]);
  const backlinks = data.links.filter((l) => l.toId === note.id).map((l) => data.notes.find((n) => n.id === l.fromId)).filter((n): n is Note => !!n);
  const outgoing = data.links.filter((l) => l.fromId === note.id).map((l) => data.notes.find((n) => n.id === l.toId)).filter((n): n is Note => !!n);
  const related = relatedNotes({ ...note, title, body }, data);

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
          <Button size="iconSm" variant="ghost" className="lg:hidden" aria-label="Back to notes" onClick={async () => { await flush(); onBack(); }}><ArrowLeft /></Button>
          <Select className="h-8 w-32" value={note.type} aria-label="Note type" onChange={(e) => void act(() => updateNote(note.id, { type: e.target.value as NoteType }))}>
            <option value="note">Note</option>
            <option value="resource">Resource</option>
            <option value="idea">Idea</option>
          </Select>
          <Input className="h-8 w-40" placeholder="Folder (a/b)" defaultValue={note.folder} aria-label="Folder" onBlur={(e) => e.target.value.trim() !== note.folder && void act(() => updateNote(note.id, { folder: e.target.value.trim().replace(/^\/+|\/+$/g, '') }))} />
          <span className="flex-1" />
          <span className="text-[11px] text-faint">{saved ? `Saved ${relative(note.updatedAt)}` : 'Saving…'}</span>
          <Button size="sm" variant={editing ? 'primary' : 'secondary'} onClick={async () => { if (editing) await flush(); setEditing(!editing); }}>
            {editing ? <><Eye /> Preview</> : <><Pencil /> Edit</>}
          </Button>
          <Button size="iconSm" variant="ghost" aria-label={note.pinned ? 'Unpin' : 'Pin'} onClick={() => void act(() => updateNote(note.id, { pinned: !note.pinned }))}>{note.pinned ? <PinOff /> : <Pin />}</Button>
          <Button size="iconSm" variant="ghost" aria-label={note.archived ? 'Restore' : 'Archive'} onClick={() => void act(() => updateNote(note.id, { archived: !note.archived }), note.archived ? 'Restored' : 'Archived')}><Archive /></Button>
          <Button
            size="iconSm"
            variant="ghost"
            aria-label="Delete note"
            onClick={async () => {
              if (await confirmAction({ title: `Delete “${note.title}”?`, body: backlinks.length ? `${backlinks.length} note(s) link here; their links will show as missing.` : undefined, confirmLabel: 'Delete', danger: true })) {
                if (timer.current) clearTimeout(timer.current);
                await act(() => deleteNote(note.id), 'Note deleted');
                navigate('/knowledge');
              }
            }}
          >
            <Trash2 />
          </Button>
        </div>
        <CardBody className="space-y-3">
          <input
            className="w-full bg-transparent font-display text-2xl font-semibold outline-none placeholder:text-faint"
            value={title}
            aria-label="Title"
            placeholder="Title"
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) schedule({ title: e.target.value, body });
            }}
          />
          {note.type === 'resource' && (
            <div className="flex items-center gap-2">
              <Input className="h-8" placeholder="https://…" defaultValue={note.url} aria-label="Resource link" onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && !/^https?:\/\//i.test(v)) return;
                if (v !== note.url) void act(() => updateNote(note.id, { url: v }));
              }} />
              {note.url && <a href={note.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-[12px] text-accent hover:underline">Open</a>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {note.tags.map((t) => (
              <Chip key={t} onClick={() => void act(() => updateNote(note.id, { tags: note.tags.filter((x) => x !== t) }))}>#{t} ×</Chip>
            ))}
            <form onSubmit={(e) => { e.preventDefault(); const t = tagText.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-'); if (t && !note.tags.includes(t)) void act(() => updateNote(note.id, { tags: [...note.tags, t] })); setTagText(''); }}>
              <Input className="h-7 w-28 text-xs" placeholder="+ tag" value={tagText} onChange={(e) => setTagText(e.target.value)} aria-label="Add tag" />
            </form>
            <RefPicker targets={targets?.filter((t) => !(t.type === 'note' && t.id === note.id))} exclude={note.refs} onPick={(r) => void act(() => updateNote(note.id, { refs: [...note.refs, r] }))} />
          </div>
          <RefChips refs={note.refs} targets={targets} onRemove={(r) => void act(() => updateNote(note.id, { refs: note.refs.filter((x) => !(x.type === r.type && x.id === r.id)) }))} />
          {editing ? (
            <Textarea
              className="min-h-[340px] font-mono text-[13px] leading-relaxed"
              value={body}
              autoFocus
              placeholder={'Write in Markdown.\n\n# Heading\n- list item\n**bold**, *italic*, `code`\n[[Another note]] links notes together.'}
              onChange={(e) => {
                setBody(e.target.value);
                schedule({ title: title.trim() ? title : note.title, body: e.target.value });
              }}
              onBlur={() => void flush()}
              aria-label="Note body"
            />
          ) : body.trim() ? (
            <div className="prose-gs min-h-24 text-[14px]" dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <button className="w-full rounded-xl border border-dashed border-line p-6 text-[13px] text-muted hover:border-line-2" onClick={() => setEditing(true)}>Empty note. Click to write.</button>
          )}
          {note.type === 'idea' && (
            <div className="flex flex-wrap gap-2 rounded-xl border border-warning/25 bg-warning/5 p-2.5 text-[12px]">
              <span className="self-center text-warning">Idea inbox:</span>
              <Button size="sm" onClick={async () => { await flush(); const t = await act(() => createTask({ title: note.title, notes: plainText(body).slice(0, 2000), status: 'inbox', links: { noteId: note.id } }), 'Task created in your inbox'); if (t) await act(() => updateNote(note.id, { archived: true })); }}><ListTodo /> Make it a task</Button>
              <Button size="sm" onClick={() => void act(() => updateNote(note.id, { type: 'note' }), 'Kept as a note')}><FileText /> Keep as note</Button>
              <Button size="sm" variant="ghost" onClick={() => void act(() => updateNote(note.id, { archived: true }), 'Archived')}><Archive /> Archive</Button>
            </div>
          )}
        </CardBody>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title={`Backlinks (${backlinks.length})`} icon={Link2} subtitle="Notes that link here" />
          <CardBody className="space-y-1">
            {backlinks.length === 0 && <p className="text-[12px] text-muted">No notes link here yet.</p>}
            {backlinks.map((n) => <a key={n.id} href={`#/knowledge/${n.id}`} className="block truncate text-[13px] hover:text-accent">{n.title}</a>)}
            {outgoing.length > 0 && (
              <div className="pt-2">
                <div className="text-[11px] font-semibold tracking-wider text-faint uppercase">Links to</div>
                {outgoing.map((n) => <a key={n.id} href={`#/knowledge/${n.id}`} className="block truncate text-[13px] hover:text-accent">{n.title}</a>)}
              </div>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Related notes" icon={Sparkles} subtitle="By links, tags, linked records and shared words" />
          <CardBody className="space-y-1.5">
            {related.length === 0 && <p className="text-[12px] text-muted">Nothing related enough yet.</p>}
            {related.map((r) => (
              <a key={r.note.id} href={`#/knowledge/${r.note.id}`} className="block hover:text-accent">
                <div className="truncate text-[13px]">{r.note.title}</div>
                <div className="truncate text-[11px] text-faint">{r.reasons.join(' · ')}</div>
              </a>
            ))}
          </CardBody>
        </Card>
      </div>
      {note.tags.length > 0 && (
        <p className="flex items-center gap-1 text-[11px] text-faint"><Hash className="size-3" /> Click a tag above to remove it.</p>
      )}
      {note.archived && <Badge tone="warning">Archived</Badge>}
    </div>
  );
}
