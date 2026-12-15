import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link2, Plus, X } from 'lucide-react';
import { db } from '@/db/db';
import type { EntityRef, EntityType } from '@/db/types';
import { useUI } from '@/app/store';
import { Button, Dialog, Input } from './ui';
import { cn } from '@/lib/utils';

export interface RefTarget extends EntityRef {
  label: string;
  kind: string;
  href?: string;
}

const KIND: Partial<Record<EntityType, string>> = {
  goal: 'Goal',
  objective: 'Objective',
  project: 'Project',
  subject: 'Subject',
  academicRecord: 'Assignment/exam',
  skillNode: 'Skill',
  skillTree: 'Skill tree',
  task: 'Task',
  note: 'Note',
};

/** Every record a note or journal entry can link to, with a label and where it opens. */
export function useRefTargets(): RefTarget[] | undefined {
  return useLiveQuery(async () => {
    const [goals, objectives, projects, subjects, records, nodes, trees, tasks, notes] = await Promise.all([
      db.goals.toArray(),
      db.objectives.toArray(),
      db.projects.toArray(),
      db.subjects.toArray(),
      db.academicRecords.toArray(),
      db.skillNodes.toArray(),
      db.skillTrees.toArray(),
      db.tasks.toArray(),
      db.notes.toArray(),
    ]);
    const out: RefTarget[] = [];
    for (const g of goals) out.push({ type: 'goal', id: g.id, label: g.title, kind: 'Goal', href: `#/objectives?goal=${g.id}` });
    for (const o of objectives) out.push({ type: 'objective', id: o.id, label: o.title, kind: 'Objective', href: `#/objectives?goal=${o.goalId}` });
    for (const p of projects) out.push({ type: 'project', id: p.id, label: p.title, kind: 'Project', href: `#/projects?project=${p.id}` });
    for (const s of subjects) out.push({ type: 'subject', id: s.id, label: s.name, kind: 'Subject', href: `#/academics?subject=${s.id}` });
    for (const r of records) out.push({ type: 'academicRecord', id: r.id, label: r.title, kind: 'Assignment/exam', href: `#/academics?subject=${r.subjectId}` });
    for (const t of trees) out.push({ type: 'skillTree', id: t.id, label: t.title, kind: 'Skill tree', href: `#/skills?tree=${t.id}` });
    for (const n of nodes) out.push({ type: 'skillNode', id: n.id, label: n.title, kind: 'Skill', href: `#/skills?tree=${n.treeId}&node=${n.id}` });
    for (const t of tasks) if (t.status !== 'cancelled') out.push({ type: 'task', id: t.id, label: t.title, kind: 'Task' });
    for (const n of notes) out.push({ type: 'note', id: n.id, label: n.title, kind: 'Note', href: `#/knowledge/${n.id}` });
    return out;
  });
}

export function RefChips({ refs, targets, onRemove, className }: { refs: EntityRef[]; targets: RefTarget[] | undefined; onRemove?: (r: EntityRef) => void; className?: string }) {
  const openTask = useUI((s) => s.openTask);
  const map = useMemo(() => new Map((targets ?? []).map((t) => [`${t.type}:${t.id}`, t])), [targets]);
  if (!refs.length) return null;
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {refs.map((r) => {
        const t = map.get(`${r.type}:${r.id}`);
        const inner = (
          <>
            <span className="text-faint">{t?.kind ?? KIND[r.type] ?? r.type}</span> {t?.label ?? 'deleted record'}
          </>
        );
        return (
          <span key={`${r.type}:${r.id}`} className={cn('inline-flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 py-0.5 text-[12px]', !t && 'opacity-60')}>
            {t?.href ? <a href={t.href} className="hover:text-accent">{inner}</a> : t && r.type === 'task' ? <button className="hover:text-accent" onClick={() => openTask(r.id)}>{inner}</button> : <span>{inner}</span>}
            {onRemove && (
              <button aria-label="Remove link" className="text-faint hover:text-danger" onClick={() => onRemove(r)}>
                <X className="size-3" />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

export function RefPicker({ targets, exclude = [], onPick, types }: { targets: RefTarget[] | undefined; exclude?: EntityRef[]; onPick: (r: EntityRef) => void; types?: EntityType[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ex = new Set(exclude.map((r) => `${r.type}:${r.id}`));
  const list = (targets ?? []).filter((t) => (!types || types.includes(t.type)) && !ex.has(`${t.type}:${t.id}`) && (!q.trim() || `${t.kind} ${t.label}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 60);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Link2 /> Link
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Link to a record" description="Goals, projects, subjects, assignments, skills, tasks or other notes.">
        <Input autoFocus placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search records" />
        <div className="mt-2 max-h-80 space-y-0.5 overflow-y-auto">
          {list.length === 0 && <p className="py-4 text-center text-[13px] text-muted">Nothing matches.</p>}
          {list.map((t) => (
            <button
              key={`${t.type}:${t.id}`}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-2"
              onClick={() => {
                onPick({ type: t.type, id: t.id });
                setOpen(false);
                setQ('');
              }}
            >
              <Plus className="size-3.5 text-faint" />
              <span className="w-28 shrink-0 text-[11px] text-faint">{t.kind}</span>
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>
      </Dialog>
    </>
  );
}
