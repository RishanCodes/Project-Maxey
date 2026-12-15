import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Brush, CheckCircle2, Database, Download, FileJson, HardDrive, LayoutDashboard, Plus, RefreshCw, Shield, ShieldCheck, Trash2, Upload, User, Wrench, X } from 'lucide-react';
import { db, currentWorkspace, setWorkspacePreference, TABLES } from '@/db/db';
import type { Preferences, ProtectedKind, ProtectedTimeRule } from '@/db/types';
import { updatePrefs } from '@/db/repo';
import {
  CSV_EXPORTS,
  DATA_GROUPS,
  checkIntegrity,
  deleteData,
  deleteEverything,
  exportBackup,
  previewRestore,
  repairIntegrity,
  restoreBackup,
  type BackupFile,
  type IntegrityIssue,
  type RestorePreview,
} from '@/db/backup';
import { DEFAULT_CATEGORIES, DEFAULT_DASHBOARD, defaultProtectedTime } from '@/db/defaults';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Field, Input, PageHeader, Segmented, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { Configuration, LearnedPanel } from '@/modules/core/Core';
import { CustomizeDialog } from '@/modules/command/CommandCentre';
import { uid } from '@/lib/id';
import { WEEKDAY_SHORT, formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';

const ACCENTS = ['#69AAFF', '#8B7CFF', '#3DD6C6', '#5ED08B', '#F2B84B', '#FF7A90'];
export const PROTECTED_KINDS: ProtectedKind[] = ['sleep', 'meal', 'recovery', 'leisure', 'personal', 'family'];

export function download(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TAB_IDS = ['profile', 'appearance', 'planning', 'data', 'workspace'] as const;
type TabId = (typeof TAB_IDS)[number];

export function Settings() {
  const prefs = useLiveQuery(() => db.preferences.get('prefs'), []);
  const [params, setParams] = useSearchParams();
  const tab = (TAB_IDS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as TabId) : 'profile';
  if (!prefs) return null;
  return (
    <div className="animate-fade-in space-y-5">
      <PageHeader eyebrow="13 · Settings" title="Settings" subtitle="Preferences, planning rules and your data. Everything is stored on this device." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          <TabsTrigger value="planning">Planning and engines</TabsTrigger>
          <TabsTrigger value="data">Data and backup</TabsTrigger>
          <TabsTrigger value="workspace">Workspace and storage</TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <Profile prefs={prefs} />
        </TabsContent>
        <TabsContent value="appearance">
          <Appearance prefs={prefs} />
        </TabsContent>
        <TabsContent value="planning">
          <div className="space-y-5">
            <ProtectedTimeEditor rules={prefs.protectedTime} onChange={(protectedTime) => act(() => updatePrefs({ protectedTime }))} />
            <WorkingDays prefs={prefs} />
            <Configuration />
            <LearnedPanel />
          </div>
        </TabsContent>
        <TabsContent value="data">
          <DataPanel />
        </TabsContent>
        <TabsContent value="workspace">
          <WorkspacePanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ------------------------------- Profile ------------------------------ */

function Profile({ prefs }: { prefs: Preferences }) {
  const [name, setName] = useState(prefs.name);
  useEffect(() => setName(prefs.name), [prefs.name]);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="You" icon={User} />
        <CardBody className="space-y-4">
          <Field label="Name" hint="Used in the daily briefing. Leave empty if you prefer.">
            <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== prefs.name && act(() => updatePrefs({ name: name.trim() }), 'Saved')} />
          </Field>
          <div className="flex flex-wrap gap-2 text-sm">
            <Link className="text-accent hover:underline" to="/onboarding">Run guided setup again</Link>
            <span className="text-faint">·</span>
            <Link className="text-accent hover:underline" to="/athletics?tab=setup">Athletics stats setup</Link>
            <span className="text-faint">·</span>
            <Link className="text-accent hover:underline" to="/journal?tab=prompts">Journal prompts</Link>
          </div>
        </CardBody>
      </Card>
      <CategoryEditor categories={prefs.categories} onChange={(categories) => act(() => updatePrefs({ categories }))} />
    </div>
  );
}

export function CategoryEditor({ categories, onChange }: { categories: string[]; onChange: (c: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (!v || categories.some((c) => c.toLowerCase() === v.toLowerCase())) return setDraft('');
    onChange([...categories, v]);
    setDraft('');
  };
  return (
    <Card>
      <CardHeader title="Life categories" subtitle="Used to group tasks, events and analytics." action={<Button size="sm" variant="ghost" onClick={() => onChange([...DEFAULT_CATEGORIES])}>Defaults</Button>} />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 py-1 text-sm">
              {c}
              <button type="button" aria-label={`Remove ${c}`} className="text-faint hover:text-danger" onClick={() => onChange(categories.filter((x) => x !== c))}>
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          {!categories.length && <span className="text-sm text-muted">No categories. Tasks will use “Personal”.</span>}
        </div>
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), add())}>
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a category" aria-label="New category" />
          <Button type="submit" variant="secondary" disabled={!draft.trim()}>
            <Plus /> Add
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

/* ------------------------------ Appearance ----------------------------- */

function Appearance({ prefs }: { prefs: Preferences }) {
  const t = prefs.theme;
  const [customize, setCustomize] = useState(false);
  const setT = (patch: Partial<Preferences['theme']>) => act(() => updatePrefs({ theme: { ...t, ...patch } }));
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Theme" icon={Brush} subtitle="The base palette is fixed to the GODSPEED identity; the accent is yours." />
        <CardBody className="space-y-4">
          <Field label="Accent colour">
            <div className="flex flex-wrap items-center gap-2">
              {ACCENTS.map((c) => (
                <button key={c} type="button" aria-label={`Accent ${c}`} onClick={() => setT({ accent: c })} className={cn('size-8 rounded-full border-2 transition', t.accent.toLowerCase() === c.toLowerCase() ? 'border-text' : 'border-transparent')} style={{ background: c }} />
              ))}
              <input type="color" aria-label="Custom accent" value={t.accent} onChange={(e) => setT({ accent: e.target.value })} className="h-8 w-10 cursor-pointer rounded border border-line bg-transparent" />
            </div>
          </Field>
          <Field label="Density">
            <Segmented value={t.density} onChange={(density) => setT({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
          </Field>
          <Field label={`Text size · ${Math.round(t.fontScale * 100)}%`}>
            <input type="range" min={0.9} max={1.25} step={0.05} value={t.fontScale} onChange={(e) => setT({ fontScale: Number(e.target.value) })} className="w-full accent-[var(--accent)]" aria-label="Text size" />
          </Field>
          <div className="space-y-2">
            <Switch checked={t.reducedMotion} onCheckedChange={(reducedMotion) => setT({ reducedMotion })} label="Reduce motion" />
            <Switch checked={t.highContrast} onCheckedChange={(highContrast) => setT({ highContrast })} label="High contrast text and borders" />
          </div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Command Centre widgets" icon={LayoutDashboard} />
        <CardBody className="space-y-3">
          <p className="text-sm text-muted">
            {prefs.dashboard.filter((w) => w.visible).length} of {prefs.dashboard.length || DEFAULT_DASHBOARD.length} widgets are visible.
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setCustomize(true)}>Choose and order widgets</Button>
            <Button variant="ghost" onClick={() => act(() => updatePrefs({ dashboard: DEFAULT_DASHBOARD.map((w) => ({ ...w })) }), 'Widgets reset')}>Reset</Button>
          </div>
        </CardBody>
      </Card>
      <CustomizeDialog open={customize} onOpenChange={setCustomize} widgets={prefs.dashboard.length ? prefs.dashboard : DEFAULT_DASHBOARD} />
    </div>
  );
}

/* ---------------------------- Protected time --------------------------- */

export function ProtectedTimeEditor({ rules, onChange, compact }: { rules: ProtectedTimeRule[]; onChange: (r: ProtectedTimeRule[]) => void; compact?: boolean }) {
  const set = (id: string, patch: Partial<ProtectedTimeRule>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const body = (
    <div className="space-y-3">
      {rules.map((r) => (
        <div key={r.id} className={cn('rounded-xl border border-line bg-surface-2/50 p-3', !r.enabled && 'opacity-60')}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Label" className="min-w-36 flex-1">
              <Input value={r.label} onChange={(e) => set(r.id, { label: e.target.value })} />
            </Field>
            <Field label="Kind">
              <Select value={r.kind} onChange={(e) => set(r.id, { kind: e.target.value as ProtectedKind })}>
                {PROTECTED_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </Select>
            </Field>
            <Field label="From">
              <Input type="time" value={r.start} onChange={(e) => e.target.value && set(r.id, { start: e.target.value })} />
            </Field>
            <Field label="To">
              <Input type="time" value={r.end} onChange={(e) => e.target.value && set(r.id, { end: e.target.value })} />
            </Field>
            <div className="flex items-center gap-2 pb-1.5">
              <Switch checked={r.enabled} onCheckedChange={(enabled) => set(r.id, { enabled })} label="On" />
              <Button variant="ghost" size="iconSm" aria-label={`Remove ${r.label}`} onClick={() => onChange(rules.filter((x) => x.id !== r.id))}>
                <Trash2 />
              </Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {WEEKDAY_SHORT.map((d, i) => (
              <Chip key={d} active={r.weekdays.includes(i)} onClick={() => set(r.id, { weekdays: r.weekdays.includes(i) ? r.weekdays.filter((x) => x !== i) : [...r.weekdays, i].sort() })}>
                {d}
              </Chip>
            ))}
            {r.end <= r.start && <span className="ml-2 text-xs text-muted">Crosses midnight</span>}
            {!r.weekdays.length && <span className="ml-2 text-xs text-warning">No days selected</span>}
          </div>
        </div>
      ))}
      {!rules.length && <p className="text-sm text-muted">No protected time. The scheduler may place work at any time inside your day.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => onChange([...rules, { id: uid(), label: 'Protected time', kind: 'personal', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '20:00', end: '21:00', enabled: true }])}>
          <Plus /> Add protected time
        </Button>
        {!compact && (
          <Button variant="ghost" size="sm" onClick={async () => (await confirmAction({ title: 'Restore default protected time?', body: 'Replaces your rules with sleep, lunch and dinner.', confirmLabel: 'Restore' })) && onChange(defaultProtectedTime())}>
            Restore defaults
          </Button>
        )}
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <Card>
      <CardHeader title="Protected time" icon={Shield} subtitle="Sleep, meals, recovery and personal time. The scheduler never places work here." />
      <CardBody>{body}</CardBody>
    </Card>
  );
}

function WorkingDays({ prefs }: { prefs: Preferences }) {
  const days = prefs.planning.workingDays;
  return (
    <Card>
      <CardHeader title="Planning days" subtitle="Days the scheduler may place flexible work. Fixed commitments still show every day." />
      <CardBody className="flex flex-wrap gap-1">
        {WEEKDAY_SHORT.map((d, i) => (
          <Chip key={d} active={days.includes(i)} onClick={() => act(() => updatePrefs({ planning: { ...prefs.planning, workingDays: days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort() } }))}>
            {d}
          </Chip>
        ))}
      </CardBody>
    </Card>
  );
}

/* --------------------------------- Data -------------------------------- */

function DataPanel() {
  const toast = useUI((s) => s.toast);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ name: string; data: BackupFile; preview: RestorePreview } | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [groups, setGroups] = useState<string[]>([]);
  const [issues, setIssues] = useState<IntegrityIssue[] | null>(null);
  const counts = useLiveQuery(async () => {
    const out: Record<string, number> = {};
    for (const g of DATA_GROUPS) {
      let n = 0;
      for (const t of g.tables) n += await (db as unknown as Record<string, { count(): Promise<number> }>)[t].count();
      out[g.id] = n;
    }
    return out;
  }, []);
  const lastBackup = typeof localStorage !== 'undefined' ? localStorage.getItem(`godspeed.lastBackup.${currentWorkspace()}`) : null;

  const doExport = async () => {
    const b = await exportBackup();
    download(`godspeed-backup-${b.exportedAt.slice(0, 10)}${currentWorkspace() === 'example' ? '-example' : ''}.json`, JSON.stringify(b, null, 2));
    localStorage.setItem(`godspeed.lastBackup.${currentWorkspace()}`, b.exportedAt);
    toast({ title: 'Backup downloaded', body: `${Object.values(b.tables).reduce((s, r) => s + (r?.length ?? 0), 0)} records` });
  };

  const onFile = async (f: File | undefined) => {
    setParseError(null);
    setPending(null);
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as BackupFile;
      setPending({ name: f.name, data, preview: await previewRestore(data) });
    } catch {
      setParseError('That file could not be read as JSON.');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const doRestore = async () => {
    if (!pending) return;
    if (mode === 'replace' && !(await confirmAction({ title: 'Replace all data?', body: 'Everything in this workspace will be replaced by the backup. Export a backup first if you might need the current data.', confirmLabel: 'Replace', danger: true }))) return;
    const r = await act(() => restoreBackup(pending.data, mode));
    if (r) {
      toast({ title: 'Restore complete', body: `${r.written} records written`, tone: 'success' });
      setPending(null);
      setTimeout(() => location.reload(), 600);
    }
  };

  const v = pending?.preview.validation;
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader title="Backup" icon={FileJson} subtitle="A complete JSON copy of this workspace, including settings." />
        <CardBody className="space-y-3">
          <Button onClick={doExport}>
            <Download /> Download backup
          </Button>
          <p className="text-xs text-muted">{lastBackup ? `Last backup from this browser: ${formatDateTime(lastBackup)}` : 'No backup has been downloaded from this browser yet.'}</p>
          <div className="border-t border-line pt-3">
            <Field label="Restore from a backup file" hint="The file is checked and previewed before anything changes.">
              <input ref={fileRef} type="file" accept="application/json,.json" aria-label="Backup file" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:text-sm file:text-text" />
            </Field>
            {parseError && <p className="mt-2 text-sm text-danger">{parseError}</p>}
          </div>
          {pending && v && (
            <div className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3" data-testid="restore-preview">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {v.ok ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-danger" />}
                {pending.name} · {v.ok ? 'valid backup' : 'cannot be restored'}
                {v.ok && pending.data.exportedAt && <span className="font-normal text-muted">exported {formatDateTime(pending.data.exportedAt)}</span>}
              </div>
              {v.errors.map((e) => (
                <p key={e} className="text-sm text-danger">{e}</p>
              ))}
              {v.warnings.length > 0 && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">{v.warnings.length} warning(s)</summary>
                  {v.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </details>
              )}
              {v.ok && (
                <>
                  <div className="max-h-56 overflow-auto rounded-lg border border-line">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-surface text-left text-faint">
                        <tr>
                          <th className="px-2 py-1">Table</th>
                          <th className="px-2 py-1 text-right">Now</th>
                          <th className="px-2 py-1 text-right">In file</th>
                          <th className="px-2 py-1 text-right">New</th>
                          <th className="px-2 py-1 text-right">Same id</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pending.preview.rows.filter((r) => r.current || r.incoming).map((r) => (
                          <tr key={r.table} className="border-t border-line/60">
                            <td className="px-2 py-1">{r.table}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.current}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.incoming}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.newRecords}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.overlapping}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Segmented value={mode} onChange={setMode} options={[{ value: 'merge', label: 'Merge (keep newer)' }, { value: 'replace', label: 'Replace everything' }]} />
                  <p className="text-xs text-muted">{mode === 'merge' ? 'Adds new records. Where both have a record, the more recently updated one is kept.' : 'Clears this workspace and loads the backup exactly.'}</p>
                </>
              )}
              <div className="flex gap-2">
                <Button disabled={!v.ok} onClick={doRestore}>
                  <Upload /> Restore
                </Button>
                <Button variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Spreadsheet exports" icon={Download} subtitle="CSV files open in any spreadsheet app." />
        <CardBody className="grid gap-2 sm:grid-cols-2">
          {CSV_EXPORTS.map((c) => (
            <Button key={c.id} variant="secondary" className="justify-start" onClick={async () => download(`godspeed-${c.id}.csv`, await c.build(), 'text/csv')}>
              <Download /> {c.label}
            </Button>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Integrity check" icon={ShieldCheck} subtitle="Looks for broken links, orphaned records and circular dependencies." />
        <CardBody className="space-y-3">
          <div className="flex gap-2">
            <Button variant="secondary" onClick={async () => setIssues(await checkIntegrity())}>
              <RefreshCw /> Run check
            </Button>
            {issues && issues.length > 0 && (
              <Button
                onClick={async () => {
                  const n = await act(() => repairIntegrity());
                  toast({ title: `Repaired ${n ?? 0} problem(s)`, tone: 'success' });
                  setIssues(await checkIntegrity());
                }}
              >
                <Wrench /> Repair
              </Button>
            )}
          </div>
          {issues && (issues.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="size-4" /> No problems found.</p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-auto text-sm">
              {issues.map((i, n) => (
                <li key={n} className="flex gap-2"><Badge tone="warning">{i.table}</Badge><span className="text-muted">{i.problem}</span></li>
              ))}
            </ul>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Delete data" icon={Trash2} subtitle="Choose what to remove. Settings are kept unless you delete everything." />
        <CardBody className="space-y-3">
          <div className="grid gap-1.5 sm:grid-cols-2">
            {DATA_GROUPS.map((g) => (
              <label key={g.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-surface-2">
                <input type="checkbox" checked={groups.includes(g.id)} onChange={(e) => setGroups(e.target.checked ? [...groups, g.id] : groups.filter((x) => x !== g.id))} className="accent-[var(--accent)]" />
                <span className="flex-1">{g.label}</span>
                <span className="text-xs tabular-nums text-faint">{counts?.[g.id] ?? '…'}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={!groups.length}
              onClick={async () => {
                if (!(await confirmAction({ title: `Delete ${groups.length} group(s)?`, body: DATA_GROUPS.filter((g) => groups.includes(g.id)).map((g) => g.label).join(', ') + '. This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
                await act(() => deleteData(groups), 'Deleted');
                setGroups([]);
              }}
            >
              <Trash2 /> Delete selected
            </Button>
            <Button
              variant="ghost"
              className="text-danger"
              onClick={async () => {
                if (!(await confirmAction({ title: 'Delete everything in this workspace?', body: 'All records and settings are erased and guided setup starts again. This cannot be undone.', confirmLabel: 'Delete everything', danger: true }))) return;
                await act(() => deleteEverything());
                location.hash = '#/onboarding';
                location.reload();
              }}
            >
              Delete everything
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/* ------------------------------ Workspace ------------------------------ */

function WorkspacePanel() {
  const ws = currentWorkspace();
  const [storage, setStorage] = useState<{ usage?: number; quota?: number; persisted?: boolean } | null>(null);
  const total = useLiveQuery(async () => {
    let n = 0;
    for (const t of TABLES) n += await (db as unknown as Record<string, { count(): Promise<number> }>)[t].count();
    return n;
  }, []);
  useEffect(() => {
    (async () => {
      const est = await navigator.storage?.estimate?.().catch(() => undefined);
      const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
      setStorage({ usage: est?.usage, quota: est?.quota, persisted });
    })();
  }, []);
  const switchTo = (next: 'real' | 'example') => {
    setWorkspacePreference(next);
    location.hash = '#/';
    location.reload();
  };
  const mb = (n?: number) => (n == null ? '—' : `${(n / 1024 / 1024).toFixed(1)} MB`);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Workspace" icon={Database} subtitle="Example data lives in a separate database and never mixes with your own." />
        <CardBody className="space-y-3">
          <p className="text-sm">
            You are in the <Badge tone={ws === 'example' ? 'violet' : 'accent'}>{ws === 'example' ? 'example workspace' : 'your workspace'}</Badge> · {total ?? '…'} records
          </p>
          {ws === 'example' ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => switchTo('real')}>Switch to my workspace</Button>
              <Button
                variant="secondary"
                onClick={async () => {
                  if (!(await confirmAction({ title: 'Reset the example workspace?', body: 'Clears the example data and creates a fresh set dated from today.', confirmLabel: 'Reset' }))) return;
                  await deleteEverything();
                  location.reload();
                }}
              >
                <RefreshCw /> Reset example data
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => switchTo('example')}>Explore the example workspace</Button>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Storage on this device" icon={HardDrive} />
        <CardBody className="space-y-2 text-sm">
          <p>Used: {mb(storage?.usage)} of {mb(storage?.quota)} available to this site</p>
          <p>
            Persistent storage:{' '}
            {storage?.persisted ? <Badge tone="success">granted</Badge> : <Badge tone="warning">not granted</Badge>}
          </p>
          {!storage?.persisted && (
            <Button size="sm" variant="secondary" onClick={async () => setStorage({ ...storage, persisted: await navigator.storage?.persist?.().catch(() => false) })}>
              Ask the browser to keep data
            </Button>
          )}
        </CardBody>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title="How your data is handled" icon={Shield} />
        <CardBody className="space-y-1.5 text-sm text-muted">
          <p>All data is stored in this browser's IndexedDB. Nothing is sent to a server, and GODSPEED makes no requests to AI services.</p>
          <p>There is no sync between devices. Use a backup file to move data, and download one regularly: clearing site data in the browser erases everything.</p>
          <p>Automations and reminders only run while the app is open. Time-based rules that were missed while it was closed run once when you return.</p>
          <p>Recommendations come from transparent rules and your own history, not from a trained model. Each one explains why it was made.</p>
        </CardBody>
      </Card>
    </div>
  );
}
