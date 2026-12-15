import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Brain, CalendarClock, FileText, GraduationCap, Library, Pencil, Plus, Scale, Target, Trash2 } from 'lucide-react';
import { db } from '@/db/db';
import type { AcademicRecord, AcademicRecordType, GradeWeight, Subject } from '@/db/types';
import { weightedGrade } from '@/core/engines/insight';
import { recommendStudySession } from '@/core/service';
import { createAcademicRecord, createNote, createSubject, deleteAcademicRecord, deleteSubject, updateAcademicRecord, updateSubject } from '@/db/repo';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { TaskRow } from '@/components/task-editor';
import { RecommendationCard } from '@/modules/core/Core';
import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Progress, Select, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { uid } from '@/lib/id';
import { DAY, formatDateTime, formatDuration, isoFromLocalInput, relative, round, toLocalInput } from '@/lib/time';

const TYPES: AcademicRecordType[] = ['assignment', 'exam', 'quiz', 'project', 'lab', 'other'];
const COLORS = ['#69AAFF', '#A48BFF', '#4FD1A5', '#F5B14C', '#FF7A85', '#5ED3F3'];

function useAcademicData() {
  return useLiveQuery(async () => {
    const [subjects, records, tasks, notes, goals] = await Promise.all([db.subjects.toArray(), db.academicRecords.toArray(), db.tasks.toArray(), db.notes.toArray(), db.goals.toArray()]);
    return { subjects, records, tasks, notes, goals };
  });
}
type Data = NonNullable<ReturnType<typeof useAcademicData>>;

const pct = (r: AcademicRecord) => (r.score != null && r.maxScore ? (r.score / r.maxScore) * 100 : null);

function studiedMinutes(r: AcademicRecord, data: Data) {
  return data.tasks.filter((t) => t.links.academicRecordId === r.id && t.status === 'done').reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
}

export function Academics() {
  const data = useAcademicData();
  const [params, setParams] = useSearchParams();
  const [subjectDialog, setSubjectDialog] = useState<{ open: boolean; subject?: Subject }>({ open: false });
  const [recordDialog, setRecordDialog] = useState<{ open: boolean; record?: AcademicRecord; subjectId?: string }>({ open: false });
  const [recId, setRecId] = useState<string | null>(null);
  if (!data) return null;
  const tab = params.get('subject') ?? 'overview';
  const setTab = (v: string) => {
    if (v === 'overview') params.delete('subject');
    else params.set('subject', v);
    setParams(params, { replace: true });
  };
  const active = data.subjects.filter((s) => s.active);
  const now = Date.now();
  const upcoming = data.records.filter((r) => r.dueAt && r.status !== 'graded' && r.status !== 'submitted' && new Date(r.dueAt).getTime() > now - DAY).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));

  const planStudy = async (r: AcademicRecord) => {
    const rec = await act(() => recommendStudySession(r.id));
    if (rec === null) useUI.getState().toast({ title: 'Enough study is already done or planned for this', body: 'Increase the record’s estimate if you need more time.' });
    else if (rec) setRecId(rec.id);
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="07 · Academics"
        title="Academics"
        subtitle="Subjects, grades with your own weights, deadlines, and study sessions scheduled around your commitments."
        actions={
          <>
            {data.subjects.length > 0 && (
              <Button size="sm" onClick={() => setRecordDialog({ open: true, subjectId: tab !== 'overview' ? tab : undefined })}>
                <Plus /> Assignment or exam
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={() => setSubjectDialog({ open: true })}>
              <Plus /> Subject
            </Button>
          </>
        }
      />
      {recId && (
        <div className="mb-4">
          <RecommendationCard id={recId} />
          <Button size="sm" variant="link" onClick={() => setRecId(null)}>Dismiss</Button>
        </div>
      )}
      {data.subjects.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No subjects yet" action={<Button variant="primary" onClick={() => setSubjectDialog({ open: true })}><Plus /> Add a subject</Button>}>
          Add your classes with their grading weights. Assignments and exams then feed deadlines, study planning and your weighted grade.
        </EmptyState>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-4">
            <TabsTrigger value="overview"><CalendarClock /> Overview</TabsTrigger>
            {data.subjects.map((s) => (
              <TabsTrigger key={s.id} value={s.id}>
                <span className="size-2 rounded-full" style={{ background: s.color }} /> {s.name}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="overview">
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <Card>
                <CardHeader title="Upcoming deadlines" icon={CalendarClock} subtitle="Not yet submitted or graded" />
                <CardBody className="space-y-2">
                  {upcoming.length === 0 && <p className="text-[13px] text-muted">Nothing due. Add assignments and exams with due dates.</p>}
                  {upcoming.map((r) => {
                    const s = data.subjects.find((x) => x.id === r.subjectId);
                    const overdue = new Date(r.dueAt!).getTime() < now;
                    const planned = data.tasks.filter((t) => t.links.academicRecordId === r.id && t.status !== 'done' && t.status !== 'cancelled').length;
                    return (
                      <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-bg/40 p-2.5">
                        <span className="size-2 rounded-full" style={{ background: s?.color }} />
                        <button className="min-w-0 flex-1 text-left" onClick={() => setRecordDialog({ open: true, record: r })}>
                          <div className="truncate text-[13px] font-medium">{r.title}</div>
                          <div className="text-[11px] text-muted">
                            {s?.name} · {r.type} · <span className={cn(overdue && 'text-danger')}>{overdue ? 'overdue' : 'due'} {relative(r.dueAt!)}</span> · studied {formatDuration(studiedMinutes(r, data)) || '0 min'}{planned ? ` · ${planned} session(s) planned` : ''}
                          </div>
                        </button>
                        <Button size="sm" onClick={() => void planStudy(r)}>
                          <Brain /> Plan study
                        </Button>
                      </div>
                    );
                  })}
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Grades" icon={Scale} subtitle="Weighted by each subject’s grading categories" />
                <CardBody className="space-y-3">
                  {active.map((s) => {
                    const g = weightedGrade(data.records.filter((r) => r.subjectId === s.id), s.weights.map((w) => ({ category: w.category, weight: w.weight })));
                    const graded = data.records.filter((r) => r.subjectId === s.id && pct(r) != null).length;
                    return (
                      <button key={s.id} className="block w-full text-left" onClick={() => setTab(s.id)}>
                        <div className="mb-1 flex items-center gap-2 text-[13px]">
                          <span className="size-2 rounded-full" style={{ background: s.color }} />
                          <span className="flex-1 font-medium">{s.name}</span>
                          <span className="tabular-nums">{g == null ? 'No grades yet' : `${round(g, 1)}%`}</span>
                          {s.targetPercent != null && <span className="text-[11px] text-faint">target {s.targetPercent}%</span>}
                        </div>
                        <Progress value={g} tone={g != null && s.targetPercent != null && g < s.targetPercent ? 'warning' : 'accent'} />
                        <div className="mt-0.5 text-[11px] text-faint">{graded} graded item(s)</div>
                      </button>
                    );
                  })}
                </CardBody>
              </Card>
            </div>
          </TabsContent>
          {data.subjects.map((s) => (
            <TabsContent key={s.id} value={s.id}>
              <SubjectView subject={s} data={data} onEdit={() => setSubjectDialog({ open: true, subject: s })} onRecord={(r) => setRecordDialog({ open: true, record: r, subjectId: s.id })} onPlan={planStudy} />
            </TabsContent>
          ))}
        </Tabs>
      )}
      <SubjectDialog open={subjectDialog.open} subject={subjectDialog.subject} goals={data.goals} onOpenChange={(o) => setSubjectDialog({ open: o })} onCreated={setTab} />
      <RecordDialog open={recordDialog.open} record={recordDialog.record} subjectId={recordDialog.subjectId} subjects={data.subjects} onOpenChange={(o) => setRecordDialog({ open: o })} />
    </div>
  );
}

function SubjectView({ subject: s, data, onEdit, onRecord, onPlan }: { subject: Subject; data: Data; onEdit: () => void; onRecord: (r?: AcademicRecord) => void; onPlan: (r: AcademicRecord) => void }) {
  const navigate = useNavigate();
  const openTask = useUI((st) => st.openTask);
  const records = data.records.filter((r) => r.subjectId === s.id).sort((a, b) => (b.dueAt ?? '').localeCompare(a.dueAt ?? ''));
  const g = weightedGrade(records, s.weights);
  const goal = data.goals.find((x) => x.id === s.goalId);
  const studyTasks = data.tasks.filter((t) => (t.links.subjectId === s.id || records.some((r) => r.id === t.links.academicRecordId)) && t.status !== 'cancelled');
  const openStudy = studyTasks.filter((t) => t.status !== 'done');
  const studied = studyTasks.filter((t) => t.status === 'done').reduce((a, t) => a + (t.actualMinutes ?? 0), 0);
  const notes = data.notes.filter((n) => !n.archived && n.refs.some((r) => r.type === 'subject' && r.id === s.id));
  const byCat = s.weights.map((w) => {
    const inCat = records.filter((r) => r.gradeCategory === w.category && pct(r) != null);
    const v = inCat.length ? (inCat.reduce((a, r) => a + r.score!, 0) / inCat.reduce((a, r) => a + r.maxScore!, 0)) * 100 : null;
    return { ...w, value: v, count: inCat.length };
  });

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
        <Card glow>
          <CardBody className="flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="size-3 rounded-full" style={{ background: s.color }} />
                <h2 className="font-display text-xl font-semibold">{s.name}</h2>
                {s.code && <Badge tone="neutral">{s.code}</Badge>}
                {!s.active && <Badge tone="neutral">inactive</Badge>}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
                {s.teacher && <span>{s.teacher}</span>}
                {goal && <a className="text-accent hover:underline" href={`#/objectives?goal=${goal.id}`}><Target className="inline size-3" /> {goal.title}</a>}
                <span>Studied {formatDuration(studied) || '0 min'} in completed sessions</span>
              </div>
            </div>
            <div className="text-right">
              <div className="font-display text-3xl font-semibold tabular-nums">{g == null ? '—' : `${round(g, 1)}%`}</div>
              <div className="text-[11px] text-muted">{s.targetPercent != null ? `target ${s.targetPercent}%` : 'weighted grade'}</div>
            </div>
            <Button size="sm" onClick={onEdit}><Pencil /> Edit</Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Assignments, exams and grades" icon={BookOpen} action={<Button size="sm" onClick={() => onRecord()}><Plus /> Add</Button>} />
          <CardBody className="space-y-1.5">
            {records.length === 0 && <p className="text-[13px] text-muted">No records yet.</p>}
            {records.map((r) => (
              <RecordRow key={r.id} r={r} data={data} onEdit={() => onRecord(r)} onPlan={() => onPlan(r)} />
            ))}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Study sessions" icon={Brain} subtitle="Tasks linked to this subject. Use Plan study on a record to schedule one automatically." action={<Button size="sm" onClick={() => openTask(null, { kind: 'study', category: s.name, links: { subjectId: s.id } })}><Plus /> Session</Button>} />
          <CardBody className="space-y-1">
            {openStudy.length === 0 ? <p className="text-[13px] text-muted">No open study sessions.</p> : openStudy.map((t) => <TaskRow key={t.id} task={t} compact />)}
          </CardBody>
        </Card>
      </div>
      <div className="min-w-0 space-y-4">
        <Card>
          <CardHeader title="Grading weights" icon={Scale} />
          <CardBody className="space-y-2 text-[13px]">
            {s.weights.length === 0 && <p className="text-muted">No categories. Every graded item counts equally by points. Add categories in Edit.</p>}
            {byCat.map((c) => (
              <div key={c.id}>
                <div className="flex justify-between">
                  <span>{c.category} <span className="text-faint">· {c.weight}%</span></span>
                  <span className="tabular-nums text-muted">{c.value == null ? 'no grades' : `${round(c.value, 1)}% (${c.count})`}</span>
                </div>
                <Progress value={c.value} className="mt-1" />
              </div>
            ))}
            {s.weights.length > 0 && byCat.some((c) => c.value == null) && g != null && <p className="text-[11px] text-faint">Categories without grades are left out of the average until they have one.</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Notes and resources"
            icon={Library}
            action={
              <Button size="sm" onClick={async () => { const n = await act(() => createNote({ title: `${s.name} notes`, folder: `School/${s.name}`, refs: [{ type: 'subject', id: s.id }] })); if (n) navigate(`/knowledge/${n.id}`); }}>
                <Plus /> Note
              </Button>
            }
          />
          <CardBody className="space-y-1.5">
            {notes.length === 0 && <p className="text-[13px] text-muted">Notes and resources linked to this subject appear here.</p>}
            {notes.map((n) => (
              <a key={n.id} href={`#/knowledge/${n.id}`} className="flex items-center gap-2 text-[13px] hover:text-accent">
                {n.type === 'resource' ? <Library className="size-3.5 text-violet" /> : <FileText className="size-3.5 text-muted" />}
                <span className="truncate">{n.title}</span>
              </a>
            ))}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function RecordRow({ r, data, onEdit, onPlan }: { r: AcademicRecord; data: Data; onEdit: () => void; onPlan: () => void }) {
  const [score, setScore] = useState('');
  const [max, setMax] = useState(r.maxScore != null ? String(r.maxScore) : '100');
  const p = pct(r);
  const studied = studiedMinutes(r, data);
  const overdue = r.dueAt && new Date(r.dueAt).getTime() < Date.now() && r.status !== 'graded' && r.status !== 'submitted';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-bg/40 p-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-medium">{r.title}</span>
          <Badge tone={r.type === 'exam' ? 'violet' : 'neutral'}>{r.type}</Badge>
          {r.gradeCategory && <Badge tone="neutral">{r.gradeCategory}</Badge>}
          <Badge tone={r.status === 'graded' ? 'success' : overdue ? 'danger' : 'accent'}>{overdue ? 'overdue' : r.status.replace('_', ' ')}</Badge>
        </div>
        <div className="mt-0.5 text-[11px] text-muted">
          {r.dueAt ? `Due ${formatDateTime(r.dueAt)}` : 'No due date'} · difficulty {r.difficulty}/5{r.estimateMinutes ? ` · needs ~${formatDuration(r.estimateMinutes)}` : ''} · studied {formatDuration(studied) || '0 min'}
        </div>
      </div>
      {p != null ? (
        <span className="text-sm font-medium tabular-nums">{r.score}/{r.maxScore} <span className="text-muted">({round(p, 1)}%)</span></span>
      ) : (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (score === '') return;
            void act(() => updateAcademicRecord(r.id, { score: Number(score), maxScore: Number(max) }), 'Grade saved');
          }}
        >
          <Input className="h-7 w-16 text-xs" type="number" min={0} step="any" placeholder="Score" value={score} onChange={(e) => setScore(e.target.value)} aria-label="Score" />
          <span className="text-faint">/</span>
          <Input className="h-7 w-16 text-xs" type="number" min={1} step="any" value={max} onChange={(e) => setMax(e.target.value)} aria-label="Max score" />
          <Button size="sm" type="submit" className="h-7" disabled={score === ''}>Grade</Button>
        </form>
      )}
      {p == null && r.dueAt && new Date(r.dueAt).getTime() > Date.now() && (
        <Button size="sm" variant="ghost" onClick={onPlan}><Brain /> Plan study</Button>
      )}
      <Button size="iconSm" variant="ghost" aria-label="Edit record" onClick={onEdit}><Pencil /></Button>
    </div>
  );
}

/* ------------------------------ Dialogs ------------------------------ */

function SubjectDialog({ open, subject, goals, onOpenChange, onCreated }: { open: boolean; subject?: Subject; goals: Data['goals']; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={subject ? 'Edit subject' : 'New subject'}>
      {open && <SubjectForm subject={subject} goals={goals} onDone={(id) => { onOpenChange(false); if (id) onCreated(id); }} />}
    </Dialog>
  );
}

function SubjectForm({ subject, goals, onDone }: { subject?: Subject; goals: Data['goals']; onDone: (id?: string) => void }) {
  const [d, setD] = useState({
    name: subject?.name ?? '',
    code: subject?.code ?? '',
    teacher: subject?.teacher ?? '',
    color: subject?.color ?? COLORS[0],
    targetPercent: subject?.targetPercent != null ? String(subject.targetPercent) : '',
    active: subject?.active ?? true,
    goalId: subject?.goalId ?? '',
  });
  const [weights, setWeights] = useState<GradeWeight[]>(subject?.weights ?? []);
  const total = weights.reduce((a, w) => a + (Number(w.weight) || 0), 0);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = { ...d, targetPercent: d.targetPercent === '' ? null : Number(d.targetPercent), goalId: d.goalId || null, weights: weights.map((w) => ({ ...w, category: w.category.trim(), weight: Number(w.weight) })) };
        if (subject) {
          const ok = await act(() => updateSubject(subject.id, payload).then(() => true), 'Subject saved');
          if (ok) onDone();
        } else {
          const s = await act(() => createSubject(payload), 'Subject added');
          if (s) onDone(s.id);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2"><Input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Chemistry" /></Field>
        <Field label="Code"><Input value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label="Teacher"><Input value={d.teacher} onChange={(e) => setD({ ...d, teacher: e.target.value })} /></Field>
        <Field label="Target grade %"><Input type="number" min={0} max={100} value={d.targetPercent} onChange={(e) => setD({ ...d, targetPercent: e.target.value })} /></Field>
        <Field label="Academic objective">
          <Select value={d.goalId} onChange={(e) => setD({ ...d, goalId: e.target.value })}>
            <option value="">None</option>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Colour">
        <div className="flex gap-2">
          {COLORS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => setD({ ...d, color: c })} className={cn('size-7 rounded-full border-2', d.color === c ? 'border-text' : 'border-transparent')} style={{ background: c }} />)}
        </div>
      </Field>
      <Field label="Grading categories" hint={weights.length ? `Total ${total}% (must be 100%)` : 'Optional. Without categories, every graded point counts equally.'} error={weights.length && Math.abs(total - 100) > 0.01 ? `Weights add up to ${total}%` : null}>
        <div className="space-y-1.5">
          {weights.map((w, i) => (
            <div key={w.id} className="flex gap-1.5">
              <Input className="h-8" value={w.category} placeholder="Category" aria-label="Category" onChange={(e) => setWeights(weights.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))} />
              <Input className="h-8 w-24" type="number" min={0} max={100} value={w.weight} aria-label="Weight %" onChange={(e) => setWeights(weights.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} />
              <Button size="iconSm" variant="ghost" aria-label="Remove category" onClick={() => setWeights(weights.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="link" onClick={() => setWeights([...weights, { id: uid(), category: '', weight: Math.max(0, 100 - total) }])}><Plus /> Category</Button>
        </div>
      </Field>
      <div className="flex justify-between pt-1">
        {subject ? (
          <div className="flex gap-1.5">
            <Button size="sm" variant="ghost" onClick={async () => { await act(() => updateSubject(subject.id, { active: !subject.active })); onDone(); }}>{subject.active ? 'Mark inactive' : 'Mark active'}</Button>
            <Button size="sm" variant="danger" onClick={async () => { if (await confirmAction({ title: `Delete ${subject.name}?`, body: 'Its assignments, exams and grades are deleted. Study tasks are kept and unlinked.', confirmLabel: 'Delete', danger: true })) { await act(() => deleteSubject(subject.id), 'Subject deleted'); onDone(); } }}><Trash2 /> Delete</Button>
          </div>
        ) : <span />}
        <Button variant="primary" type="submit" disabled={!d.name.trim()}>Save</Button>
      </div>
    </form>
  );
}

function RecordDialog({ open, record, subjectId, subjects, onOpenChange }: { open: boolean; record?: AcademicRecord; subjectId?: string; subjects: Subject[]; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={record ? 'Edit record' : 'New assignment or exam'}>
      {open && <RecordForm record={record} subjectId={subjectId} subjects={subjects} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function RecordForm({ record, subjectId, subjects, onDone }: { record?: AcademicRecord; subjectId?: string; subjects: Subject[]; onDone: () => void }) {
  const [d, setD] = useState({
    subjectId: record?.subjectId ?? subjectId ?? subjects[0]?.id ?? '',
    type: record?.type ?? ('assignment' as AcademicRecordType),
    title: record?.title ?? '',
    gradeCategory: record?.gradeCategory ?? '',
    dueAt: toLocalInput(record?.dueAt),
    status: record?.status ?? ('upcoming' as AcademicRecord['status']),
    score: record?.score != null ? String(record.score) : '',
    maxScore: record?.maxScore != null ? String(record.maxScore) : '',
    estimateMinutes: record?.estimateMinutes != null ? String(record.estimateMinutes) : '',
    difficulty: record?.difficulty ?? 3,
    notes: record?.notes ?? '',
  });
  const subject = subjects.find((s) => s.id === d.subjectId);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = {
          subjectId: d.subjectId,
          type: d.type,
          title: d.title,
          gradeCategory: d.gradeCategory || subject?.weights[0]?.category || '',
          dueAt: isoFromLocalInput(d.dueAt),
          status: d.status,
          score: d.score === '' ? null : Number(d.score),
          maxScore: d.maxScore === '' ? null : Number(d.maxScore),
          estimateMinutes: d.estimateMinutes === '' ? null : Number(d.estimateMinutes),
          difficulty: d.difficulty as AcademicRecord['difficulty'],
          notes: d.notes,
        };
        const ok = record ? await act(() => updateAcademicRecord(record.id, payload).then(() => true), 'Saved') : await act(() => createAcademicRecord(payload).then(() => true), 'Added');
        if (ok) onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Subject">
          <Select value={d.subjectId} onChange={(e) => setD({ ...d, subjectId: e.target.value, gradeCategory: '' })} disabled={!!record}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Type">
          <Select value={d.type} onChange={(e) => setD({ ...d, type: e.target.value as AcademicRecordType })}>
            {TYPES.map((t) => <option key={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Title" className="col-span-2"><Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
        <Field label="Due"><Input type="datetime-local" value={d.dueAt} onChange={(e) => setD({ ...d, dueAt: e.target.value })} /></Field>
        <Field label="Grading category">
          <Select value={d.gradeCategory || subject?.weights[0]?.category || ''} onChange={(e) => setD({ ...d, gradeCategory: e.target.value })}>
            {subject?.weights.length ? subject.weights.map((w) => <option key={w.id}>{w.category}</option>) : <option value="">None</option>}
          </Select>
        </Field>
        <Field label="Status">
          <Select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as AcademicRecord['status'] })}>
            {(['upcoming', 'in_progress', 'submitted', 'graded'] as const).map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </Select>
        </Field>
        <Field label="Difficulty">
          <Select value={d.difficulty} onChange={(e) => setD({ ...d, difficulty: Number(e.target.value) as AcademicRecord['difficulty'] })}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <Field label="Study time needed (min)" hint="Blank uses a default from type and difficulty"><Input type="number" min={0} value={d.estimateMinutes} onChange={(e) => setD({ ...d, estimateMinutes: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Score"><Input type="number" min={0} step="any" value={d.score} onChange={(e) => setD({ ...d, score: e.target.value })} /></Field>
          <Field label="Out of"><Input type="number" min={0} step="any" value={d.maxScore} onChange={(e) => setD({ ...d, maxScore: e.target.value })} /></Field>
        </div>
      </div>
      <Field label="Notes"><Textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      <div className="flex justify-between pt-1">
        {record ? (
          <Button size="sm" variant="danger" onClick={async () => { if (await confirmAction({ title: `Delete “${record.title}”?`, body: 'Linked study tasks are kept and unlinked.', confirmLabel: 'Delete', danger: true })) { await act(() => deleteAcademicRecord(record.id), 'Deleted'); onDone(); } }}><Trash2 /> Delete</Button>
        ) : <span />}
        <Button variant="primary" type="submit" disabled={!d.title.trim() || !d.subjectId}>Save</Button>
      </div>
    </form>
  );
}
