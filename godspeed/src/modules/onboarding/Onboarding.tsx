import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, ArrowRight, Check, Plus, Sparkles, Trash2 } from 'lucide-react';
import { db, currentWorkspace, setWorkspacePreference } from '@/db/db';
import type { Preferences, ProtectedTimeRule } from '@/db/types';
import { createGoal, updatePrefs } from '@/db/repo';
import { createEvent } from '@/db/repo/calendar';
import { createProject, createSubject } from '@/db/repo/modules';
import { useUI } from '@/app/store';
import { Button, Card, Chip, Field, Input, Select, Switch } from '@/components/ui';
import { LogoMark } from '@/components/logo';
import { CategoryEditor, ProtectedTimeEditor } from '@/modules/settings/Settings';
import { WEEKDAY_SHORT, atTime } from '@/lib/time';
import { uid } from '@/lib/id';
import { cn } from '@/lib/utils';

interface Commitment {
  id: string;
  title: string;
  weekdays: number[];
  start: string;
  end: string;
  category: string;
}
interface Named {
  id: string;
  title: string;
  category: string;
}

const STEPS = ['Welcome', 'About you', 'Your day', 'Commitments', 'Protected time', 'Goals and work', 'Planning style', 'Done'] as const;

/**
 * Guided, skippable setup. Nothing is invented: every record created here comes from what
 * the person typed. Records are written only when they press Finish.
 */
export function Onboarding() {
  const prefs = useLiveQuery(() => db.preferences.get('prefs'), []);
  if (!prefs) return null;
  return <Wizard prefs={prefs} />;
}

function Wizard({ prefs }: { prefs: Preferences }) {
  const navigate = useNavigate();
  const toast = useUI((s) => s.toast);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(prefs.name);
  const [categories, setCategories] = useState(prefs.categories);
  const [planning, setPlanning] = useState(prefs.planning);
  const [rules, setRules] = useState<ProtectedTimeRule[]>(prefs.protectedTime);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [goals, setGoals] = useState<Named[]>([]);
  const [projects, setProjects] = useState<Named[]>([]);
  const [subjects, setSubjects] = useState<Named[]>([]);
  const example = currentWorkspace() === 'example';

  const skip = async () => {
    await updatePrefs({ onboardingComplete: true });
    navigate('/', { replace: true });
  };

  const exploreExample = () => {
    setWorkspacePreference('example');
    location.hash = '#/';
    location.reload();
  };

  const validate = (): string | null => {
    if (step === 2 && planning.dayEnd <= planning.dayStart) return 'Your day must end after it starts.';
    if (step === 3) {
      for (const c of commitments) {
        if (!c.title.trim()) return 'Give every commitment a name, or remove it.';
        if (!c.weekdays.length) return `Pick at least one day for “${c.title}”.`;
        if (c.end <= c.start) return `“${c.title}” must end after it starts.`;
      }
    }
    return null;
  };

  const next = () => {
    const err = validate();
    setError(err);
    if (!err) setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      await updatePrefs({ name: name.trim(), categories, planning, protectedTime: rules });
      const today = new Date();
      for (const c of commitments) {
        await createEvent({
          title: c.title.trim(),
          kind: 'fixed',
          category: c.category,
          start: atTime(today, c.start).toISOString(),
          end: atTime(today, c.end).toISOString(),
          recurrence: { freq: 'weekly', interval: 1, weekdays: [...c.weekdays].sort(), until: null },
          flexible: false,
        });
      }
      for (const g of goals.filter((x) => x.title.trim())) await createGoal({ title: g.title.trim(), category: g.category });
      for (const p of projects.filter((x) => x.title.trim())) await createProject({ title: p.title.trim(), category: p.category });
      for (const s of subjects.filter((x) => x.title.trim())) await createSubject({ name: s.title.trim() });
      await updatePrefs({ onboardingComplete: true });
      toast({ title: 'Your workspace is ready', tone: 'success' });
      navigate('/', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const cat0 = categories[0] ?? 'Personal';

  return (
    <div className="flex min-h-dvh items-start justify-center bg-bg px-4 py-8 sm:items-center">
      <div className="w-full max-w-2xl">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <LogoMark size={28} />
            <span className="font-display text-sm font-semibold tracking-[0.2em]">GODSPEED OS</span>
          </div>
          {step < STEPS.length - 1 && (
            <Button variant="ghost" size="sm" onClick={skip}>
              Skip setup
            </Button>
          )}
        </div>
        <div className="mb-4 flex gap-1" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <div key={s} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-accent' : 'bg-surface-2')} title={s} />
          ))}
        </div>
        <Card className="p-5 sm:p-7">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-faint">
            Step {step + 1} of {STEPS.length} · {STEPS[step]}
          </div>

          {step === 0 && (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-semibold sm:text-3xl">Your life. Your system. Your direction.</h1>
              <p className="text-muted">
                A few questions set up your schedule, the time you want protected and what you're working toward. Every answer is optional and can be changed later in Settings. Nothing you don't enter is made up.
              </p>
              {example && <p className="rounded-lg border border-violet/30 bg-violet/10 p-3 text-sm text-violet">You're in the example workspace. Setup here only changes the example data.</p>}
              <div className="flex flex-wrap gap-2 pt-2">
                <Button onClick={next}>
                  Start setup <ArrowRight />
                </Button>
                {!example && (
                  <Button variant="secondary" onClick={exploreExample}>
                    <Sparkles /> Explore with example data first
                  </Button>
                )}
              </div>
              <p className="text-xs text-faint">Example data lives in a separate workspace and never mixes with yours.</p>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-semibold">About you</h2>
              <Field label="What should GODSPEED call you?" hint="Optional.">
                <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </Field>
              <CategoryEditor categories={categories} onChange={setCategories} />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-semibold">Your day</h2>
              <p className="text-sm text-muted">The scheduler only places work between these times, on the days you choose.</p>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Day starts">
                  <Input type="time" value={planning.dayStart} onChange={(e) => e.target.value && setPlanning({ ...planning, dayStart: e.target.value })} />
                </Field>
                <Field label="Day ends">
                  <Input type="time" value={planning.dayEnd} onChange={(e) => e.target.value && setPlanning({ ...planning, dayEnd: e.target.value })} />
                </Field>
              </div>
              <Field label="Days to plan work on">
                <div className="flex flex-wrap gap-1">
                  {WEEKDAY_SHORT.map((d, i) => (
                    <Chip key={d} active={planning.workingDays.includes(i)} onClick={() => setPlanning({ ...planning, workingDays: planning.workingDays.includes(i) ? planning.workingDays.filter((x) => x !== i) : [...planning.workingDays, i].sort() })}>
                      {d}
                    </Chip>
                  ))}
                </div>
              </Field>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-semibold">Fixed commitments</h2>
              <p className="text-sm text-muted">School, work, team practice: anything that repeats every week and can't move. They become recurring calendar events.</p>
              {commitments.map((c) => {
                const set = (patch: Partial<Commitment>) => setCommitments(commitments.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));
                return (
                  <div key={c.id} className="space-y-2 rounded-xl border border-line bg-surface-2/50 p-3">
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="Name" className="min-w-40 flex-1">
                        <Input value={c.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. School" />
                      </Field>
                      <Field label="From">
                        <Input type="time" value={c.start} onChange={(e) => e.target.value && set({ start: e.target.value })} />
                      </Field>
                      <Field label="To">
                        <Input type="time" value={c.end} onChange={(e) => e.target.value && set({ end: e.target.value })} />
                      </Field>
                      <Field label="Category">
                        <Select value={c.category} onChange={(e) => set({ category: e.target.value })}>
                          {categories.map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </Select>
                      </Field>
                      <Button variant="ghost" size="iconSm" className="mb-1" aria-label="Remove commitment" onClick={() => setCommitments(commitments.filter((x) => x.id !== c.id))}>
                        <Trash2 />
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {WEEKDAY_SHORT.map((d, i) => (
                        <Chip key={d} active={c.weekdays.includes(i)} onClick={() => set({ weekdays: c.weekdays.includes(i) ? c.weekdays.filter((x) => x !== i) : [...c.weekdays, i] })}>
                          {d}
                        </Chip>
                      ))}
                    </div>
                  </div>
                );
              })}
              <Button variant="secondary" size="sm" onClick={() => setCommitments([...commitments, { id: uid(), title: '', weekdays: [1, 2, 3, 4, 5], start: '08:30', end: '15:30', category: cat0 }])}>
                <Plus /> Add a commitment
              </Button>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-semibold">Protected time</h2>
              <p className="text-sm text-muted">Sleep, meals, recovery and time for yourself. Work is never scheduled here. Adjust or remove the suggestions.</p>
              <ProtectedTimeEditor rules={rules} onChange={setRules} compact />
            </div>
          )}

          {step === 5 && (
            <div className="space-y-5">
              <h2 className="font-display text-xl font-semibold">Goals and work</h2>
              <p className="text-sm text-muted">Add a few things you're working toward. Objectives, milestones and tasks can be added later.</p>
              <NamedList label="Goals" placeholder="e.g. Make the varsity team" items={goals} setItems={setGoals} categories={categories} />
              <NamedList label="Projects" placeholder="e.g. Portfolio website" items={projects} setItems={setProjects} categories={categories} />
              <NamedList label="School subjects" placeholder="e.g. Chemistry" items={subjects} setItems={setSubjects} />
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-semibold">Planning style</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Default task length (minutes)">
                  <Input type="number" min={5} max={240} value={planning.defaultTaskMinutes} onChange={(e) => setPlanning({ ...planning, defaultTaskMinutes: Math.max(5, Number(e.target.value) || 30) })} />
                </Field>
                <Field label="Most focused minutes per day">
                  <Input type="number" min={30} max={960} step={15} value={planning.maxFocusMinutesPerDay} onChange={(e) => setPlanning({ ...planning, maxFocusMinutesPerDay: Math.max(30, Number(e.target.value) || 240) })} />
                </Field>
              </div>
              <div className="space-y-2">
                <Switch checked={planning.preferMornings} onCheckedChange={(v) => setPlanning({ ...planning, preferMornings: v })} label="Put demanding work in the morning" />
                <Switch checked={planning.allowSplitting} onCheckedChange={(v) => setPlanning({ ...planning, allowSplitting: v })} label="Split long tasks across several blocks" />
              </div>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-3">
              <h2 className="font-display text-xl font-semibold">Ready</h2>
              <ul className="space-y-1 text-sm text-muted">
                <li>{name.trim() ? `Name: ${name.trim()}` : 'No name set'}</li>
                <li>{categories.length} categories · day {planning.dayStart}–{planning.dayEnd}</li>
                <li>{commitments.length} fixed commitment(s) · {rules.filter((r) => r.enabled).length} protected time rule(s)</li>
                <li>{goals.filter((g) => g.title.trim()).length} goal(s) · {projects.filter((g) => g.title.trim()).length} project(s) · {subjects.filter((g) => g.title.trim()).length} subject(s)</li>
              </ul>
              <p className="text-sm text-muted">Next, capture a few tasks with <kbd className="rounded border border-line px-1">N</kbd> or the + button and GODSPEED will start planning.</p>
            </div>
          )}

          {error && <p className="mt-4 text-sm text-danger" role="alert">{error}</p>}

          {step > 0 && (
            <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
              <Button variant="ghost" onClick={() => (setError(null), setStep(step - 1))} disabled={busy}>
                <ArrowLeft /> Back
              </Button>
              {step < STEPS.length - 1 ? (
                <Button onClick={next}>
                  Continue <ArrowRight />
                </Button>
              ) : (
                <Button onClick={finish} disabled={busy}>
                  <Check /> {busy ? 'Saving…' : 'Finish setup'}
                </Button>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function NamedList({ label, placeholder, items, setItems, categories }: { label: string; placeholder: string; items: Named[]; setItems: (x: Named[]) => void; categories?: string[] }) {
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold">{label}</div>
      {items.map((it) => (
        <div key={it.id} className="flex gap-2">
          <Input aria-label={`${label} name`} value={it.title} placeholder={placeholder} onChange={(e) => setItems(items.map((x) => (x.id === it.id ? { ...x, title: e.target.value } : x)))} />
          {categories && (
            <Select aria-label="Category" className="w-36" value={it.category} onChange={(e) => setItems(items.map((x) => (x.id === it.id ? { ...x, category: e.target.value } : x)))}>
              {categories.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          )}
          <Button variant="ghost" size="iconSm" className="mt-1" aria-label="Remove" onClick={() => setItems(items.filter((x) => x.id !== it.id))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => setItems([...items, { id: uid(), title: '', category: categories?.[0] ?? '' }])}>
        <Plus /> Add {label.toLowerCase().replace(/s$/, '').replace('school subject', 'subject')}
      </Button>
    </div>
  );
}
