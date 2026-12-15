import { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Brain, CheckSquare, FileText, FolderKanban, GraduationCap, Network, Plus, Search, Target, CalendarPlus, NotebookPen, Activity } from 'lucide-react';
import { useUI } from '@/app/store';
import { NAV } from '@/app/nav';
import { COMMANDS } from '@/core/commands';
import { db } from '@/db/db';

/** Global search + command palette. Searches records across modules and runs Core commands. */
export function CommandPalette() {
  const { paletteOpen, setPalette, setCapture, openTask } = useUI();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!paletteOpen) setQ('');
  }, [paletteOpen]);

  const term = q.trim().toLowerCase();
  const results = useLiveQuery(async () => {
    if (term.length < 2) return null;
    const match = (s: string | undefined) => !!s && s.toLowerCase().includes(term);
    const [tasks, notes, goals, projects, subjects, nodes, records] = await Promise.all([
      db.tasks.filter((t) => match(t.title) || match(t.notes) || t.tags.some((x) => match(x))).limit(8).toArray(),
      db.notes.filter((n) => match(n.title) || match(n.body) || n.tags.some((x) => match(x))).limit(8).toArray(),
      db.goals.filter((g) => match(g.title) || match(g.description)).limit(5).toArray(),
      db.projects.filter((p) => match(p.title) || match(p.description)).limit(5).toArray(),
      db.subjects.filter((s) => match(s.name)).limit(5).toArray(),
      db.skillNodes.filter((s) => match(s.title) || match(s.description)).limit(5).toArray(),
      db.academicRecords.filter((r) => match(r.title)).limit(5).toArray(),
    ]);
    return { tasks, notes, goals, projects, subjects, nodes, records };
  }, [term]);

  const go = (path: string) => {
    setPalette(false);
    navigate(path);
  };

  const actions = useMemo(
    () => [
      { label: 'New task', icon: CheckSquare, run: () => openTask(null) },
      { label: 'Quick capture', icon: Plus, run: () => setCapture(true) },
      { label: 'New calendar event', icon: CalendarPlus, run: () => navigate('/planner?new=event') },
      { label: 'New note', icon: FileText, run: () => navigate('/knowledge?new=1') },
      { label: 'Write today’s journal', icon: NotebookPen, run: () => navigate('/journal?today=1') },
      { label: 'Log athletic session', icon: Activity, run: () => navigate('/athletics?log=session') },
    ],
    [navigate, openTask, setCapture],
  );

  const item = 'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted aria-selected:bg-accent-soft aria-selected:text-text';
  const group = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.1em] [&_[cmdk-group-heading]]:text-faint';

  return (
    <DialogPrimitive.Root open={paletteOpen} onOpenChange={setPalette}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#03060c]/75 backdrop-blur-sm" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[8vh] z-50 w-[calc(100vw-1.5rem)] max-w-2xl -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-[#0e141f] shadow-2xl animate-rise">
          <DialogPrimitive.Title className="sr-only">Search and commands</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">Search your records, open a module or run a GODSPEED Core command.</DialogPrimitive.Description>
          <Command shouldFilter={term.length < 2} loop>
            <div className="flex items-center gap-2 border-b border-line px-4">
              <Search className="size-4 text-faint" />
              <Command.Input value={q} onValueChange={setQ} placeholder="Search tasks, notes, goals… or run a command" className="h-14 flex-1 bg-transparent text-[15px] text-text outline-none placeholder:text-faint" />
            </div>
            <Command.List className="max-h-[60vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted">No matches. Try another word.</Command.Empty>
              {results && (
                <>
                  {results.tasks.length > 0 && (
                    <Command.Group heading="Tasks" className={group}>
                      {results.tasks.map((t) => (
                        <Command.Item key={t.id} value={`task-${t.id}`} className={item} onSelect={() => { setPalette(false); openTask(t.id); }}>
                          <CheckSquare className="size-4 text-accent" />
                          <span className={t.status === 'done' ? 'line-through opacity-60' : ''}>{t.title}</span>
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}
                  {results.notes.length > 0 && (
                    <Command.Group heading="Notes" className={group}>
                      {results.notes.map((n) => (
                        <Command.Item key={n.id} value={`note-${n.id}`} className={item} onSelect={() => go(`/knowledge/${n.id}`)}>
                          <FileText className="size-4 text-accent" />
                          {n.title}
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}
                  {results.goals.length + results.projects.length + results.subjects.length + results.nodes.length + results.records.length > 0 && (
                    <Command.Group heading="Records" className={group}>
                      {results.goals.map((g) => (
                        <Command.Item key={g.id} value={`goal-${g.id}`} className={item} onSelect={() => go(`/objectives/${g.id}`)}>
                          <Target className="size-4 text-accent" /> {g.title}
                        </Command.Item>
                      ))}
                      {results.projects.map((p) => (
                        <Command.Item key={p.id} value={`project-${p.id}`} className={item} onSelect={() => go(`/projects/${p.id}`)}>
                          <FolderKanban className="size-4 text-accent" /> {p.title}
                        </Command.Item>
                      ))}
                      {results.subjects.map((s) => (
                        <Command.Item key={s.id} value={`subject-${s.id}`} className={item} onSelect={() => go(`/academics/${s.id}`)}>
                          <GraduationCap className="size-4 text-accent" /> {s.name}
                        </Command.Item>
                      ))}
                      {results.records.map((r) => (
                        <Command.Item key={r.id} value={`rec-${r.id}`} className={item} onSelect={() => go(`/academics/${r.subjectId}`)}>
                          <GraduationCap className="size-4 text-accent" /> {r.title} <span className="text-faint">· {r.type}</span>
                        </Command.Item>
                      ))}
                      {results.nodes.map((n) => (
                        <Command.Item key={n.id} value={`skill-${n.id}`} className={item} onSelect={() => go(`/skills/${n.treeId}?node=${n.id}`)}>
                          <Network className="size-4 text-accent" /> {n.title}
                        </Command.Item>
                      ))}
                    </Command.Group>
                  )}
                </>
              )}
              {term.length < 2 && (
                <>
                  <Command.Group heading="GODSPEED Core" className={group}>
                    {COMMANDS.map((c) => (
                      <Command.Item key={c.id} value={`${c.label} ${c.keywords.join(' ')}`} className={item} onSelect={() => go(`/core?run=${c.id}`)}>
                        <Brain className="size-4 text-accent" />
                        <span className="flex-1">{c.label}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                  <Command.Group heading="Actions" className={group}>
                    {actions.map((a) => (
                      <Command.Item key={a.label} value={a.label} className={item} onSelect={() => { setPalette(false); a.run(); }}>
                        <a.icon className="size-4 text-accent" />
                        {a.label}
                      </Command.Item>
                    ))}
                  </Command.Group>
                  <Command.Group heading="Go to" className={group}>
                    {NAV.map((n) => (
                      <Command.Item key={n.to} value={`go ${n.label}`} className={item} onSelect={() => go(n.to)}>
                        <n.icon className="size-4 text-accent" />
                        <span className="flex-1">{n.label}</span>
                        <span className="font-mono text-[10px] text-faint">{n.number}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                </>
              )}
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
