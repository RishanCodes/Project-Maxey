import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Award, BookOpen, Check, ClipboardCheck, Download, GitBranch, Lock, Network, Pencil, Plus, Settings2, Timer, Trash2, Upload, X } from 'lucide-react';
import { db } from '@/db/db';
import type { MasteryRank, MasteryRequirement, SkillAssessment, SkillDependency, SkillNode, SkillState, SkillTree } from '@/db/types';
import { MASTERY_RANKS } from '@/db/types';
import { canMaster, prerequisitesOf } from '@/core/engines/goal';
import {
  addPracticeMinutes,
  addSkillDependency,
  createSkillNode,
  createSkillTree,
  deleteSkillNode,
  deleteSkillTree,
  exportSkillTree,
  importSkillTree,
  moveSkillNode,
  recordAssessment,
  removeSkillDependency,
  setSkillState,
  updateSkillNode,
  updateSkillTree,
} from '@/db/repo';
import { act, useUI } from '@/app/store';
import { confirmAction } from '@/components/confirm';
import { TaskRow } from '@/components/task-editor';
import { Badge, Button, Card, CardBody, CardHeader, Chip, Dialog, EmptyState, Field, Input, PageHeader, Select, Switch, Textarea } from '@/components/ui';
import { cn } from '@/lib/utils';
import { uid } from '@/lib/id';
import { formatDate, formatDateTime, formatDuration } from '@/lib/time';

export const STATE_STYLE: Record<SkillState, { label: string; ring: string; dot: string; tone: 'neutral' | 'accent' | 'warning' | 'success' | 'violet' }> = {
  locked: { label: 'Locked', ring: 'border-line bg-[#0d121b] text-faint', dot: 'bg-faint', tone: 'neutral' },
  available: { label: 'Available', ring: 'border-accent/40 bg-surface', dot: 'bg-accent', tone: 'accent' },
  learning: { label: 'Learning', ring: 'border-violet/60 bg-violet/10', dot: 'bg-violet', tone: 'violet' },
  practicing: { label: 'Practicing', ring: 'border-warning/60 bg-warning/10', dot: 'bg-warning', tone: 'warning' },
  mastered: { label: 'Mastered', ring: 'border-success/60 bg-success/10 shadow-[0_0_18px_-6px_var(--color-success)]', dot: 'bg-success', tone: 'success' },
};

function useSkillData() {
  return useLiveQuery(async () => {
    const [trees, nodes, deps, assessments, tasks] = await Promise.all([db.skillTrees.toArray(), db.skillNodes.toArray(), db.skillDependencies.toArray(), db.skillAssessments.toArray(), db.tasks.toArray()]);
    return { trees, nodes, deps, assessments, tasks };
  });
}
type Data = NonNullable<ReturnType<typeof useSkillData>>;

export function SkillTrees() {
  const data = useSkillData();
  const [params, setParams] = useSearchParams();
  const [treeDialog, setTreeDialog] = useState<{ open: boolean; tree?: SkillTree }>({ open: false });
  const fileRef = useRef<HTMLInputElement>(null);
  if (!data) return null;
  const tree = data.trees.find((t) => t.id === params.get('tree')) ?? data.trees[0];
  const select = (id: string) => {
    params.set('tree', id);
    params.delete('node');
    setParams(params, { replace: true });
  };

  const onImport = async (file: File) => {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      useUI.getState().toast({ title: 'That file is not valid JSON', tone: 'error' });
      return;
    }
    const t = await act(() => importSkillTree(parsed), 'Skill tree imported');
    if (t) select(t.id);
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="05 · Skill Trees"
        title="Skill Trees"
        subtitle="Prerequisites unlock skills. Mastery is earned through assessments, logged practice and confirmed evidence."
        actions={
          <>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Upload /> Import
            </Button>
            <Button variant="primary" size="sm" onClick={() => setTreeDialog({ open: true })}>
              <Plus /> Tree
            </Button>
          </>
        }
      />
      {data.trees.length === 0 ? (
        <EmptyState icon={Network} title="No skill trees yet" action={<Button variant="primary" onClick={() => setTreeDialog({ open: true })}><Plus /> Create a skill tree</Button>}>
          Map a skill as a graph: each node is a skill, each connection a prerequisite. You can also import a tree exported from GODSPEED.
        </EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {data.trees.map((t) => {
              const ns = data.nodes.filter((n) => n.treeId === t.id);
              const m = ns.filter((n) => n.state === 'mastered').length;
              return (
                <Chip key={t.id} active={tree?.id === t.id} onClick={() => select(t.id)}>
                  {t.title} <span className="text-faint">{m}/{ns.length}</span>
                </Chip>
              );
            })}
          </div>
          {tree && (
            <ReactFlowProvider>
              <TreeWorkspace key={tree.id} tree={tree} data={data} onEditTree={() => setTreeDialog({ open: true, tree })} />
            </ReactFlowProvider>
          )}
        </>
      )}
      <TreeDialog open={treeDialog.open} tree={treeDialog.tree} onOpenChange={(o) => setTreeDialog({ open: o })} onCreated={select} />
    </div>
  );
}

type SkillNodeData = { node: SkillNode; useRanks: boolean; selected: boolean; missing: number };
type FlowNode = Node<SkillNodeData, 'skill'>;

function SkillNodeView({ data }: NodeProps<FlowNode>) {
  const { node, useRanks, selected } = data;
  const st = STATE_STYLE[node.state];
  const req = node.requirements.length;
  const done = req - data.missing;
  return (
    <div className={cn('w-[190px] rounded-xl border px-3 py-2.5 text-left transition-shadow', st.ring, selected && 'outline-2 outline-offset-2 outline-accent')}>
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center gap-2">
        <span className={cn('size-2 shrink-0 rounded-full', st.dot)} />
        <span className={cn('truncate text-[13px] font-medium', node.state === 'locked' ? 'text-muted' : 'text-text')}>{node.title}</span>
        {node.state === 'locked' && <Lock className="ml-auto size-3 shrink-0 text-faint" />}
        {useRanks && node.rank && <span className="ml-auto rounded bg-bg/60 px-1.5 font-display text-[11px] font-bold text-accent">{node.rank}</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10px] whitespace-nowrap text-muted">
        <span>{st.label}</span>
        {req > 0 && node.state !== 'mastered' && <span>· {done}/{req} requirements</span>}
        {node.practiceMinutes > 0 && <span>· {formatDuration(node.practiceMinutes)}</span>}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
const nodeTypes = { skill: SkillNodeView };

function TreeWorkspace({ tree, data, onEditTree }: { tree: SkillTree; data: Data; onEditTree: () => void }) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('node');
  const treeNodes = useMemo(() => data.nodes.filter((n) => n.treeId === tree.id), [data.nodes, tree.id]);
  const treeDeps = useMemo(() => data.deps.filter((d) => d.treeId === tree.id), [data.deps, tree.id]);
  const nodeMap = useMemo(() => new Map(treeNodes.map((n) => [n.id, n])), [treeNodes]);
  const rf = useReactFlow();
  const [newTitle, setNewTitle] = useState('');

  const buildNodes = useCallback(
    (): FlowNode[] =>
      treeNodes.map((n) => ({
        id: n.id,
        type: 'skill',
        position: n.position,
        data: { node: n, useRanks: tree.useRanks, selected: n.id === selectedId, missing: canMaster(n, data.assessments, nodeMap, treeDeps).missing.filter((m) => !m.startsWith('All prerequisite') && !m.startsWith('Add at least')).length },
      })),
    [treeNodes, tree.useRanks, selectedId, data.assessments, nodeMap, treeDeps],
  );
  const [nodes, setNodes] = useState<FlowNode[]>(buildNodes);
  useEffect(() => setNodes(buildNodes()), [buildNodes]);

  const edges: Edge[] = treeDeps.map((d) => {
    const from = nodeMap.get(d.fromId);
    const met = from?.state === 'mastered';
    return {
      id: d.id,
      source: d.fromId,
      target: d.toId,
      animated: !met && nodeMap.get(d.toId)?.state !== 'locked',
      style: { stroke: met ? 'var(--color-success)' : undefined, strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: met ? 'var(--color-success)' : '#2f4466' },
    };
  });

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => setNodes((ns) => changes.applyTo(ns)), []);
  const onConnect = useCallback((c: Connection) => {
    if (c.source && c.target) void act(() => addSkillDependency(tree.id, c.source, c.target), 'Prerequisite added');
  }, [tree.id]);
  const select = (id: string | null) => {
    if (id) params.set('node', id);
    else params.delete('node');
    setParams(params, { replace: true });
  };

  const addNode = async () => {
    const title = newTitle.trim();
    if (!title) return;
    const center = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const sel = selectedId ? nodeMap.get(selectedId) : null;
    const position = sel ? { x: sel.position.x, y: sel.position.y + 130 } : { x: Math.round(center.x - 95), y: Math.round(center.y - 30) };
    const n = await act(() => createSkillNode({ treeId: tree.id, title, position }));
    if (!n) return;
    if (sel) await act(() => addSkillDependency(tree.id, sel.id, n.id));
    setNewTitle('');
    select(n.id);
  };

  const mastered = treeNodes.filter((n) => n.state === 'mastered').length;
  const selected = selectedId ? nodeMap.get(selectedId) : undefined;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{tree.title}</span>
              <Badge tone="neutral">{tree.domain}</Badge>
              {tree.useRanks && <Badge tone="accent">ranks F–SS</Badge>}
            </div>
            <div className="text-[11px] text-muted">
              {mastered}/{treeNodes.length} mastered · {treeNodes.filter((n) => n.state === 'locked').length} locked · drag from a node’s bottom handle to another node to make it a prerequisite
            </div>
          </div>
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void addNode(); }}>
            <Input className="h-8 w-44" placeholder={selected ? `New skill after ${selected.title}` : 'New skill'} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} aria-label="New skill title" />
            <Button size="sm" type="submit" disabled={!newTitle.trim()}>
              <Plus /> Add
            </Button>
          </form>
          <Button size="sm" variant="ghost" onClick={async () => { const x = await act(() => exportSkillTree(tree.id)); if (x) download(`${tree.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.skilltree.json`, JSON.stringify(x, null, 2)); }}>
            <Download /> Export
          </Button>
          <Button size="iconSm" variant="ghost" aria-label="Tree settings" onClick={onEditTree}>
            <Settings2 />
          </Button>
        </div>
        <div className="h-[62vh] min-h-[420px]">
          {treeNodes.length === 0 ? (
            <EmptyState className="h-full" icon={GitBranch} title="Empty tree">
              Add your first skill above. Select a skill before adding the next one to make it a prerequisite automatically.
            </EmptyState>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onNodeDragStop={(_, n) => void moveSkillNode(n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) })}
              onConnect={onConnect}
              onNodeClick={(_, n) => select(n.id)}
              onPaneClick={() => select(null)}
              onEdgeClick={async (_, e) => {
                const from = nodeMap.get(e.source)?.title;
                const to = nodeMap.get(e.target)?.title;
                if (await confirmAction({ title: 'Remove this prerequisite?', body: `“${from}” will no longer be required for “${to}”.`, confirmLabel: 'Remove', danger: true })) await act(() => removeSkillDependency(e.id), 'Prerequisite removed');
              }}
              deleteKeyCode={null}
              fitView
              fitViewOptions={{ padding: 0.25, maxZoom: 1.1 }}
              minZoom={0.2}
              forceColorMode="dark"
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#243149" />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeColor={(n) => ({ locked: '#2a3446', available: '#69aaff', learning: '#a78bfa', practicing: '#f5b14c', mastered: '#3ecf8e' })[(n.data as SkillNodeData).node.state]} maskColor="rgba(9,12,18,0.7)" className="!hidden sm:!block" />
            </ReactFlow>
          )}
        </div>
      </Card>
      <div className="min-w-0">
        {selected ? (
          <NodePanel key={selected.id} node={selected} tree={tree} data={data} deps={treeDeps} nodeMap={nodeMap} onClose={() => select(null)} />
        ) : (
          <Card>
            <CardHeader title="How this tree works" icon={Network} />
            <CardBody className="space-y-2 text-[13px] text-muted">
              <p><span className="text-text">Locked</span> skills unlock automatically once every prerequisite is mastered.</p>
              <p><span className="text-text">Learning → Practicing → Mastered</span> is your progress. Mastery needs every requirement met: passed assessments, logged practice minutes, or confirmed checklist items.</p>
              <p>Completing a task linked to a skill adds its minutes as practice, but never marks it mastered on its own.</p>
              <p>Circular prerequisites are rejected. Click a connection to remove it.</p>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function NodePanel({ node, tree, data, deps, nodeMap, onClose }: { node: SkillNode; tree: SkillTree; data: Data; deps: SkillDependency[]; nodeMap: Map<string, SkillNode>; onClose: () => void }) {
  const openTask = useUI((s) => s.openTask);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(node.title);
  const [description, setDescription] = useState(node.description);
  const [practice, setPractice] = useState('');
  const assessments = data.assessments.filter((a) => a.nodeId === node.id).sort((a, b) => b.date.localeCompare(a.date));
  const check = canMaster(node, assessments, nodeMap, deps);
  const prereqs = prerequisitesOf(node.id, deps).map((id) => nodeMap.get(id)).filter(Boolean) as SkillNode[];
  const unlocks = deps.filter((d) => d.fromId === node.id).map((d) => nodeMap.get(d.toId)).filter(Boolean) as SkillNode[];
  const tasks = data.tasks.filter((t) => t.links.skillNodeId === node.id && t.status !== 'cancelled');
  const st = STATE_STYLE[node.state];

  const move = (to: SkillState) => act(() => setSkillState(node.id, to), to === 'mastered' ? 'Mastered!' : `Moved to ${STATE_STYLE[to].label}`);

  return (
    <Card className="space-y-0">
      <div className="flex items-start gap-2 border-b border-line p-4">
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await act(() => updateSkillNode(node.id, { title, description }).then(() => true));
                if (ok) setEditing(false);
              }}
            >
              <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Skill title" autoFocus />
              <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Skill description" />
              <div className="flex gap-1.5">
                <Button size="sm" type="submit" variant="primary">Save</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-lg font-semibold">{node.title}</h3>
                <Badge tone={st.tone}>{st.label}</Badge>
                {tree.useRanks && node.rank && <Badge tone="accent">Rank {node.rank}</Badge>}
              </div>
              {node.description && <p className="mt-1 text-[13px] text-muted">{node.description}</p>}
            </>
          )}
        </div>
        {!editing && (
          <Button size="iconSm" variant="ghost" aria-label="Edit skill" onClick={() => setEditing(true)}>
            <Pencil />
          </Button>
        )}
        <Button size="iconSm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>

      <div className="space-y-4 p-4">
        <div>
          <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase">Progress</div>
          {node.state === 'locked' ? (
            <p className="text-[13px] text-muted">Locked until {prereqs.filter((p) => p.state !== 'mastered').map((p) => `“${p.title}”`).join(', ')} {prereqs.filter((p) => p.state !== 'mastered').length > 1 ? 'are' : 'is'} mastered.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(['available', 'learning', 'practicing'] as const).map((s) => (
                <Chip key={s} active={node.state === s} onClick={() => void move(s)}>
                  {STATE_STYLE[s].label}
                </Chip>
              ))}
              <Button size="sm" variant={check.ok ? 'primary' : 'outline'} disabled={node.state === 'mastered'} onClick={() => void move('mastered')} title={check.ok ? 'All requirements met' : check.missing.join('\n')}>
                <Award /> {node.state === 'mastered' ? `Mastered ${node.masteredAt ? formatDate(node.masteredAt) : ''}` : 'Mark mastered'}
              </Button>
            </div>
          )}
          {node.state !== 'mastered' && node.state !== 'locked' && check.missing.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[12px] text-muted">
              {check.missing.map((m) => (
                <li key={m}>• {m}</li>
              ))}
            </ul>
          )}
        </div>

        {tree.useRanks && (
          <Field label="Rank">
            <Select value={node.rank ?? ''} onChange={(e) => void act(() => updateSkillNode(node.id, { rank: (e.target.value || null) as MasteryRank | null }))}>
              <option value="">Unranked</option>
              {MASTERY_RANKS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
        )}

        <Requirements node={node} />

        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase">
            <Timer className="size-3" /> Practice · {formatDuration(node.practiceMinutes) || '0 min'}
          </div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const m = Number(practice);
              if (!(m > 0)) return;
              void act(() => addPracticeMinutes(node.id, m), `Logged ${m} min`).then(() => setPractice(''));
            }}
          >
            <Input className="h-8" type="number" min={1} placeholder="Minutes practised" value={practice} onChange={(e) => setPractice(e.target.value)} aria-label="Practice minutes" />
            <Button size="sm" type="submit" disabled={!(Number(practice) > 0)}>Log</Button>
          </form>
        </div>

        <Assessments node={node} assessments={assessments} useRanks={tree.useRanks} />

        <Resources node={node} />

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-faint uppercase">
            <span>Linked actions</span>
            <Button size="sm" variant="link" className="h-auto p-0 text-[11px]" onClick={() => openTask(null, { title: `Practise ${node.title}`, links: { skillNodeId: node.id }, category: tree.category, kind: 'training' })}>
              <Plus /> Practice task
            </Button>
          </div>
          {tasks.length === 0 ? <p className="text-[12px] text-muted">None yet. Completed linked tasks add their time as practice.</p> : tasks.map((t) => <TaskRow key={t.id} task={t} compact />)}
        </div>

        <div className="grid grid-cols-2 gap-3 text-[12px]">
          <div>
            <div className="mb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">Requires</div>
            {prereqs.length ? prereqs.map((p) => <div key={p.id} className="flex items-center gap-1.5"><span className={cn('size-1.5 rounded-full', STATE_STYLE[p.state].dot)} />{p.title}</div>) : <span className="text-muted">Nothing</span>}
          </div>
          <div>
            <div className="mb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">Unlocks</div>
            {unlocks.length ? unlocks.map((p) => <div key={p.id} className="flex items-center gap-1.5"><span className={cn('size-1.5 rounded-full', STATE_STYLE[p.state].dot)} />{p.title}</div>) : <span className="text-muted">Nothing</span>}
          </div>
        </div>

        {node.history.length > 0 && (
          <details className="text-[12px]">
            <summary className="cursor-pointer text-[11px] font-semibold tracking-wider text-faint uppercase">History ({node.history.length})</summary>
            <ul className="mt-1.5 space-y-1">
              {node.history.slice().reverse().map((h, i) => (
                <li key={i} className="text-muted">
                  <span className="text-faint">{formatDateTime(h.at)}</span> · {h.from} → <span className="text-text">{h.to}</span> · {h.reason}
                </li>
              ))}
            </ul>
          </details>
        )}

        <Button
          size="sm"
          variant="danger"
          onClick={async () => {
            if (await confirmAction({ title: `Delete “${node.title}”?`, body: 'Its prerequisites, assessments and history are removed.', confirmLabel: 'Delete', danger: true })) {
              await act(() => deleteSkillNode(node.id), 'Skill deleted');
              onClose();
            }
          }}
        >
          <Trash2 /> Delete skill
        </Button>
      </div>
    </Card>
  );
}

function Requirements({ node }: { node: SkillNode }) {
  const [text, setText] = useState('');
  const [type, setType] = useState<MasteryRequirement['type']>('assessment');
  const [target, setTarget] = useState(80);
  const save = (requirements: MasteryRequirement[]) => act(() => updateSkillNode(node.id, { requirements }));
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase">
        <ClipboardCheck className="size-3" /> Mastery requirements
      </div>
      <div className="space-y-1.5">
        {node.requirements.length === 0 && <p className="text-[12px] text-muted">None yet. Add at least one so mastery can be demonstrated.</p>}
        {node.requirements.map((r) => {
          const met = r.type === 'practice' ? node.practiceMinutes >= r.target : r.met;
          return (
            <div key={r.id} className="rounded-lg border border-line/70 bg-bg/40 px-2.5 py-1.5 text-[12px]">
              <div className="flex items-center gap-2">
                {r.type === 'checklist' ? (
                  <button aria-label={r.met ? 'Unconfirm' : 'Confirm'} onClick={() => void save(node.requirements.map((x) => (x.id === r.id ? { ...x, met: !x.met } : x)))} className={cn('grid size-4 place-items-center rounded border', r.met ? 'border-success bg-success/20 text-success' : 'border-line-2')}>
                    {r.met && <Check className="size-3" />}
                  </button>
                ) : (
                  <span className={cn('size-1.5 rounded-full', met ? 'bg-success' : 'bg-faint')} />
                )}
                <span className="flex-1">{r.text}</span>
                <Badge tone="neutral">{r.type === 'assessment' ? `score ≥ ${r.target}` : r.type === 'practice' ? `${r.target} min` : 'checklist'}</Badge>
                <button aria-label="Remove requirement" className="text-faint hover:text-danger" onClick={() => void save(node.requirements.filter((x) => x.id !== r.id))}>
                  <X className="size-3.5" />
                </button>
              </div>
              {r.type === 'checklist' && (
                <Input
                  className="mt-1.5 h-7 text-[11px]"
                  placeholder="Evidence (what shows you can do this?)"
                  defaultValue={r.evidence}
                  onBlur={(e) => e.target.value !== r.evidence && void save(node.requirements.map((x) => (x.id === r.id ? { ...x, evidence: e.target.value } : x)))}
                  aria-label="Evidence"
                />
              )}
            </div>
          );
        })}
      </div>
      <form
        className="mt-2 flex flex-wrap gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void save([...node.requirements, { id: uid(), text: text.trim(), type, target: type === 'checklist' ? 0 : target, met: false, evidence: '' }]).then(() => setText(''));
        }}
      >
        <Input className="h-8 min-w-0 flex-1" placeholder="e.g. 8/10 under pressure" value={text} onChange={(e) => setText(e.target.value)} aria-label="Requirement" />
        <Select className="h-8 w-auto" value={type} onChange={(e) => { const t = e.target.value as MasteryRequirement['type']; setType(t); setTarget(t === 'practice' ? 120 : 80); }} aria-label="Requirement type">
          <option value="assessment">Assessment</option>
          <option value="practice">Practice time</option>
          <option value="checklist">Checklist</option>
        </Select>
        {type !== 'checklist' && <Input className="h-8 w-20" type="number" min={1} value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-label={type === 'practice' ? 'Minutes' : 'Score'} />}
        <Button size="sm" type="submit" disabled={!text.trim()}>Add</Button>
      </form>
    </div>
  );
}

function Assessments({ node, assessments, useRanks }: { node: SkillNode; assessments: SkillAssessment[]; useRanks: boolean }) {
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState('');
  const [rank, setRank] = useState<MasteryRank | ''>('');
  const [assessor, setAssessor] = useState('Self');
  const [notes, setNotes] = useState('');
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-faint uppercase">
        <span className="flex items-center gap-1.5"><Award className="size-3" /> Assessments</span>
        <Button size="sm" variant="link" className="h-auto p-0 text-[11px]" onClick={() => setOpen(!open)}>
          <Plus /> Record
        </Button>
      </div>
      {open && (
        <form
          className="mb-2 space-y-1.5 rounded-lg border border-line p-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await act(() => recordAssessment({ nodeId: node.id, score: Number(score), rank: rank || null, assessor, notes }).then(() => true), 'Assessment recorded');
            if (ok) {
              setOpen(false);
              setScore('');
              setNotes('');
            }
          }}
        >
          <div className="flex gap-1.5">
            <Input className="h-8" type="number" min={0} max={100} placeholder="Score 0–100" value={score} onChange={(e) => setScore(e.target.value)} aria-label="Score" />
            {useRanks && (
              <Select className="h-8 w-24" value={rank} onChange={(e) => setRank(e.target.value as MasteryRank | '')} aria-label="Rank">
                <option value="">Rank</option>
                {MASTERY_RANKS.map((r) => <option key={r}>{r}</option>)}
              </Select>
            )}
            <Input className="h-8" placeholder="Assessor" value={assessor} onChange={(e) => setAssessor(e.target.value)} aria-label="Assessor" />
          </div>
          <Input className="h-8" placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
          <p className="text-[11px] text-faint">Passing uses the highest assessment requirement’s target, or 70 when there is none.</p>
          <Button size="sm" type="submit" variant="primary" disabled={score === ''}>Save assessment</Button>
        </form>
      )}
      {assessments.length === 0 ? (
        <p className="text-[12px] text-muted">No assessments recorded.</p>
      ) : (
        <div className="space-y-1">
          {assessments.slice(0, 6).map((a) => (
            <div key={a.id} className="flex items-center gap-2 text-[12px]">
              <span className="w-20 text-faint">{formatDate(a.date)}</span>
              <span className="tabular-nums">{a.score}/100</span>
              <Badge tone={a.passed ? 'success' : 'neutral'}>{a.passed ? 'passed' : 'not passed'}</Badge>
              {a.rank && <Badge tone="accent">{a.rank}</Badge>}
              <span className="truncate text-muted">{a.assessor}{a.notes ? ` · ${a.notes}` : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Resources({ node }: { node: SkillNode }) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase">
        <BookOpen className="size-3" /> Resources
      </div>
      {node.resources.map((r) => (
        <div key={r.id} className="flex items-center gap-2 text-[12px]">
          {r.url ? <a href={r.url} target="_blank" rel="noreferrer noopener" className="truncate text-accent hover:underline">{r.title || r.url}</a> : <span className="truncate">{r.title}</span>}
          <button aria-label="Remove resource" className="ml-auto text-faint hover:text-danger" onClick={() => void act(() => updateSkillNode(node.id, { resources: node.resources.filter((x) => x.id !== r.id) }))}>
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <form
        className="mt-1.5 flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() && !url.trim()) return;
          if (url && !/^https?:\/\//i.test(url)) {
            useUI.getState().toast({ title: 'Links must start with http:// or https://', tone: 'error' });
            return;
          }
          void act(() => updateSkillNode(node.id, { resources: [...node.resources, { id: uid(), title: title.trim() || url.trim(), url: url.trim(), noteId: null }] })).then(() => { setTitle(''); setUrl(''); });
        }}
      >
        <Input className="h-8" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Resource title" />
        <Input className="h-8" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Resource link" />
        <Button size="sm" type="submit">Add</Button>
      </form>
    </div>
  );
}

function TreeDialog({ open, tree, onOpenChange, onCreated }: { open: boolean; tree?: SkillTree; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={tree ? 'Skill tree settings' : 'New skill tree'}>
      {open && <TreeForm tree={tree} onDone={(id) => { onOpenChange(false); if (id) onCreated(id); }} />}
    </Dialog>
  );
}

function TreeForm({ tree, onDone }: { tree?: SkillTree; onDone: (id?: string) => void }) {
  const [d, setD] = useState({ title: tree?.title ?? '', description: tree?.description ?? '', category: tree?.category ?? 'Personal', domain: tree?.domain ?? ('general' as SkillTree['domain']), useRanks: tree?.useRanks ?? false });
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (tree) {
          const ok = await act(() => updateSkillTree(tree.id, d).then(() => true), 'Saved');
          if (ok) onDone();
        } else {
          const t = await act(() => createSkillTree(d), 'Skill tree created');
          if (t) onDone(t.id);
        }
      }}
    >
      <Field label="Title">
        <Input autoFocus value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="e.g. Ball handling" />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Input value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} />
        </Field>
        <Field label="Domain">
          <Select value={d.domain} onChange={(e) => setD({ ...d, domain: e.target.value as SkillTree['domain'] })}>
            {(['general', 'athletic', 'academic', 'creative', 'technical'] as const).map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
      </div>
      <Switch checked={d.useRanks} onCheckedChange={(v) => setD({ ...d, useRanks: v })} label="Use mastery ranks (F, E, D, C, B, A, S, SS)" />
      <div className="flex justify-between gap-2 pt-1">
        {tree ? (
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              if (await confirmAction({ title: `Delete “${tree.title}”?`, body: 'All of its skills, prerequisites and assessments are deleted. Export it first if you want a copy.', confirmLabel: 'Delete tree', danger: true })) {
                await act(() => deleteSkillTree(tree.id), 'Skill tree deleted');
                onDone();
              }
            }}
          >
            <Trash2 /> Delete tree
          </Button>
        ) : (
          <span />
        )}
        <Button variant="primary" type="submit" disabled={!d.title.trim()}>
          {tree ? 'Save' : 'Create'}
        </Button>
      </div>
    </form>
  );
}
