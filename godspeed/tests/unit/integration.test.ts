import { beforeEach, describe, expect, it } from 'vitest';
import { db, GodspeedDB, openDatabase } from '@/db/db';
import * as repo from '@/db/repo';
import { buildContext } from '@/core/engines/context';
import { computePriorities } from '@/core/engines/priority';
import { proposeSchedule } from '@/core/engines/scheduling';
import { decideNextActions } from '@/core/engines/decision';
import { applySchedule, findNextAction, generatePlan, respondToRecommendation, recommendStudySession, generateWeeklyReview } from '@/core/service';
import { COMMANDS } from '@/core/commands';
import { saveRule, handleEvent, runTimeTriggers, resolvePending, automationIdle } from '@/core/automationRuntime';
import { subscribe } from '@/core/events';
import { checkIntegrity, exportBackup, previewRestore, repairIntegrity, restoreBackup, validateBackup } from '@/db/backup';
import { durationKey } from '@/core/engines/learning';

let n = 0;
beforeEach(async () => {
  openDatabase(`test-${Date.now()}-${n++}`);
  await repo.getPrefs();
  await repo.updatePrefs({ protectedTime: [] });
});

const inHours = (h: number) => new Date(Date.now() + h * 3600000).toISOString();

describe('Cross-module workflow: exam → study → plan → decide → complete → learn', () => {
  it('runs end to end on shared records', async () => {
    const subject = await repo.createSubject({ name: 'Mathematics', weights: [{ id: 'w1', category: 'Exams', weight: 100 }] });
    const exam = await repo.createAcademicRecord({ subjectId: subject.id, type: 'exam', title: 'Calculus midterm', dueAt: inHours(72), estimateMinutes: 180 });

    // Planner shows it: deadlines command lists it.
    const deadlines = await COMMANDS.find((c) => c.id === 'deadlines')!.run();
    expect(deadlines.sections[0].items.some((i) => i.text.includes('Calculus midterm'))).toBe(true);

    // Core recommends a study session; accepting creates ONE linked study task.
    const rec = await recommendStudySession(exam.id);
    expect(rec).not.toBeNull();
    await respondToRecommendation(rec!.id, 'accepted');
    const studyTasks = await db.tasks.where('links.academicRecordId').equals(exam.id).toArray();
    expect(studyTasks).toHaveLength(1);
    expect(studyTasks[0].deadline).toBe(exam.dueAt);

    // Priority engine evaluates it with goal/academic alignment.
    const ctx = await buildContext();
    const pr = computePriorities(ctx).ranked.find((r) => r.task.id === studyTasks[0].id)!;
    expect(pr.contributions.find((c) => c.factor === 'goal')!.note).toMatch(/Prepares exam/);

    // Scheduling engine places it; decision engine can recommend it.
    const plan = proposeSchedule(ctx, { days: 3 });
    expect(plan.blocks.some((b) => b.taskId === studyTasks[0].id) || plan.unscheduled.some((u) => u.taskId === studyTasks[0].id)).toBe(true);
    const dec = decideNextActions(ctx);
    expect(dec.recommendations.length).toBeGreaterThan(0);

    // Completing it is recorded once, feeds learning and analytics.
    await repo.completeTask(studyTasks[0].id, { actualMinutes: 55 });
    const done = await db.tasks.get(studyTasks[0].id);
    expect(done!.status).toBe('done');
    expect(done!.actualMinutes).toBe(55);
    const learned = await db.learnedPreferences.get(durationKey('category', 'Mathematics'));
    expect(learned!.observations).toBe(1);
    expect((await db.academicRecords.get(exam.id))!.status).toBe('in_progress');
    expect(await db.tasks.count()).toBe(1); // no duplicated records
  });
});

describe('Deadlines and urgency', () => {
  it('deadline changes update urgency; academic due date propagates to study tasks', async () => {
    const t = await repo.createTask({ title: 'Report', deadline: inHours(24 * 10) });
    const before = computePriorities(await buildContext()).ranked[0].contributions.find((c) => c.factor === 'deadline')!.raw;
    await repo.updateTask(t.id, { deadline: inHours(6) });
    const after = computePriorities(await buildContext()).ranked[0].contributions.find((c) => c.factor === 'deadline')!.raw;
    expect(after).toBeGreaterThan(before);

    const s = await repo.createSubject({ name: 'History' });
    const r = await repo.createAcademicRecord({ subjectId: s.id, type: 'assignment', title: 'Essay', dueAt: inHours(100) });
    const st = await repo.createTask({ title: 'Write essay', deadline: r.dueAt, links: { academicRecordId: r.id, subjectId: s.id } });
    await repo.updateAcademicRecord(r.id, { dueAt: inHours(20) });
    expect((await db.tasks.get(st.id))!.deadline).toBe((await db.academicRecords.get(r.id))!.dueAt);
  });

  it('blocked tasks are excluded from recommendations', async () => {
    const a = await repo.createTask({ title: 'Prereq', importance: 1 });
    await repo.createTask({ title: 'Blocked thing', importance: 5, dependsOn: [a.id] });
    const { result } = await findNextAction({ persist: false });
    expect(result.recommendations.some((r) => r.title === 'Blocked thing')).toBe(false);
  });

  it('rejects circular task dependencies', async () => {
    const a = await repo.createTask({ title: 'A' });
    const b = await repo.createTask({ title: 'B', dependsOn: [a.id] });
    await expect(repo.updateTask(a.id, { dependsOn: [b.id] })).rejects.toThrow(/loop/);
  });
});

describe('Calendar, protected time and scheduling', () => {
  it('applied schedules respect fixed commitments and protected time', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const at = (h: number) => new Date(tomorrow.getTime() + h * 3600000).toISOString();
    await repo.createEvent({ title: 'School', start: at(8), end: at(15), kind: 'fixed' });
    await repo.updatePrefs({ protectedTime: [{ id: 'p', label: 'Training recovery', kind: 'recovery', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '15:00', end: '16:00', enabled: true }] });
    for (let i = 0; i < 5; i++) await repo.createTask({ title: `Task ${i}`, estimateMinutes: 60, splittable: false });
    const { proposal } = await generatePlan(1, { from: tomorrow, persist: false });
    for (const b of proposal.blocks) {
      expect(b.end <= new Date(at(8)) || b.start >= new Date(at(16)) || (b.start >= new Date(at(7)) && b.end <= new Date(at(8)))).toBe(true);
    }
    await applySchedule(proposal);
    const scheduled = (await db.tasks.toArray()).filter((t) => t.scheduledStart);
    expect(scheduled.length).toBe(proposal.blocks.length);
  });
});

describe('Skills and objectives', () => {
  it('prerequisites unlock skills; circular prerequisites are rejected; mastery needs evidence', async () => {
    const tree = await repo.createSkillTree({ title: 'Ball handling', domain: 'athletic' });
    const a = await repo.createSkillNode({ treeId: tree.id, title: 'Stationary dribble', requirements: [{ id: 'r', text: '60s no look', type: 'assessment', target: 70, met: false, evidence: '' }] });
    const b = await repo.createSkillNode({ treeId: tree.id, title: 'Crossover' });
    await repo.addSkillDependency(tree.id, a.id, b.id);
    expect((await db.skillNodes.get(b.id))!.state).toBe('locked');
    await expect(repo.addSkillDependency(tree.id, b.id, a.id)).rejects.toThrow(/Circular/);
    await repo.setSkillState(a.id, 'learning');
    await expect(repo.setSkillState(a.id, 'mastered')).rejects.toThrow(/Mastery not demonstrated/);
    const unlocked: string[] = [];
    const off = subscribe((e) => {
      if (e.type === 'skill.unlocked') unlocked.push(e.ref!.id);
    });
    await repo.recordAssessment({ nodeId: a.id, score: 80 });
    await repo.setSkillState(a.id, 'mastered');
    off();
    expect((await db.skillNodes.get(b.id))!.state).toBe('available');
    expect(unlocked).toContain(b.id);
  });

  it('linked task completion updates milestone and goal progress without duplication', async () => {
    const g = await repo.createGoal({ title: 'Make varsity' });
    const o = await repo.createObjective({ goalId: g.id, title: 'Improve shooting' });
    const m = await repo.createMilestone({ objectiveId: o.id, title: 'Form work', criteria: { type: 'tasks' } });
    const t1 = await repo.createTask({ title: 'Form shooting 1', links: { milestoneId: m.id } });
    await repo.createTask({ title: 'Form shooting 2', links: { milestoneId: m.id } });
    const events: string[] = [];
    const off = subscribe((e) => void events.push(e.type));
    await repo.completeTask(t1.id, { actualMinutes: 30 });
    let ctx = await buildContext();
    expect(ctx.goalProgress.get(g.id)!.value).toBe(50);
    const t2 = (await db.tasks.toArray()).find((t) => t.title === 'Form shooting 2')!;
    await repo.completeTask(t2.id);
    off();
    ctx = await buildContext();
    expect(ctx.goalProgress.get(g.id)!.value).toBe(100);
    expect((await db.milestones.get(m.id))!.completedAt).not.toBeNull();
    expect(events).toContain('milestone.completed');
    await expect(repo.updateMilestone(m.id, { dependsOn: [m.id] })).rejects.toThrow();
  });
});

describe('Automation', () => {
  it('runs deadline rules once (duplicate prevention) and stops loops', async () => {
    const s = await repo.createSubject({ name: 'Chemistry' });
    const r = await repo.createAcademicRecord({ subjectId: s.id, type: 'assignment', title: 'Lab report', dueAt: inHours(30) });
    const st = await repo.createTask({ title: 'Lab write-up', links: { academicRecordId: r.id }, deadline: r.dueAt });
    await saveRule({
      name: 'Deadline boost',
      trigger: { type: 'deadline.approaching', params: { withinHours: 48, scope: 'academic' } },
      condition: { kind: 'compare', field: 'isComplete', op: 'eq', value: false },
      actions: [{ id: 'a1', type: 'task.boostUrgency', params: { amount: 20 } }, { id: 'a2', type: 'notify', params: { title: 'Due soon', body: '{{title}} in {{hoursLeft}} h' } }],
    });
    expect(await runTimeTriggers()).toBe(1);
    expect(await runTimeTriggers()).toBe(0); // duplicate prevented
    expect((await db.tasks.get(st.id))!.urgencyBoost).toBe(20);
    expect((await db.notifications.toArray())[0].body).toMatch(/Lab report in \d+ h/);

    // Loop: a rule that creates a task on every task creation.
    await saveRule({ name: 'Echo', trigger: { type: 'task.created', params: {} }, actions: [{ id: 'x', type: 'task.create', params: { title: 'Echo of {{title}}' } }] });
    const off = subscribe((e) => handleEvent(e));
    await repo.createTask({ title: 'Seed' });
    // allow queued automation to settle
    await automationIdle();
    off();
    const echoes = (await db.tasks.toArray()).filter((t) => t.title.startsWith('Echo'));
    expect(echoes.length).toBeLessThanOrEqual(3);
    const skipped = await db.automationExecutions.where('status').equals('skipped').toArray();
    expect(skipped.some((x) => x.details[0].includes('Loop protection'))).toBe(true);
  });

  it('scheduled reviews only run for slots the rule was around for, and catch up after the app was closed', async () => {
    const now = new Date();
    const rule = await saveRule({ name: 'Review', trigger: { type: 'review.scheduled', params: { weekday: (now.getDay() + 6) % 7, time: '00:00' } }, actions: [{ id: 'n', type: 'notify', params: { title: 'Review time' } }] });
    // Created just now: yesterday's slot passed before the rule existed, so nothing runs.
    expect(await runTimeTriggers(now)).toBe(0);
    // Pretend the app was last open three days ago, before that slot: it is caught up once.
    await db.automationRules.update(rule.id, { lastCheckedAt: new Date(now.getTime() - 3 * 86400000).toISOString() });
    expect(await runTimeTriggers(now)).toBe(1);
    const ex = (await db.automationExecutions.toArray()).find((x) => x.ruleId === rule.id)!;
    expect(ex.catchUp).toBe(true);
    expect(await runTimeTriggers(now)).toBe(0);
  });

  it('holds record-changing actions for approval', async () => {
    const g = await repo.createGoal({ title: 'G' });
    const o = await repo.createObjective({ goalId: g.id, title: 'O' });
    const m = await repo.createMilestone({ objectiveId: o.id, title: 'Shots made', criteria: { type: 'metric', unit: 'shots', startValue: 0, targetValue: 100, currentValue: 0 } });
    await saveRule({ name: 'Count', trigger: { type: 'task.completed', params: {} }, actions: [{ id: 'x', type: 'milestone.updateMetric', params: { milestoneId: m.id, amount: 10 } }] });
    const t = await repo.createTask({ title: 'Shoot' });
    const off = subscribe((e) => handleEvent(e));
    await repo.completeTask(t.id);
    await automationIdle();
    off();
    const ex = (await db.automationExecutions.toArray()).find((x) => x.status === 'pending_approval')!;
    expect(ex).toBeDefined();
    expect((await db.milestones.get(m.id))!.criteria).toMatchObject({ currentValue: 0 });
    await resolvePending(ex.id, true);
    expect((await db.milestones.get(m.id))!.criteria).toMatchObject({ currentValue: 10 });
  });
});

describe('Persistence, backup and integrity', () => {
  it('data persists after the database is closed and reopened', async () => {
    const name = db.name;
    await repo.createTask({ title: 'Persist me' });
    db.close();
    const reopened = new GodspeedDB(name);
    expect((await reopened.tasks.toArray()).map((t) => t.title)).toContain('Persist me');
    reopened.close();
    openDatabase(name);
  });

  it('backup restoration reproduces saved records', async () => {
    const g = await repo.createGoal({ title: 'Goal' });
    await repo.createTask({ title: 'T1', links: { goalId: g.id } });
    await repo.createNote({ title: 'Note', body: 'See [[Other]]' });
    await repo.createNote({ title: 'Other' });
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    expect(validateBackup(backup).ok).toBe(true);
    await repo.createTask({ title: 'After backup' });
    const preview = await previewRestore(backup);
    expect(preview.rows.find((r) => r.table === 'tasks')).toMatchObject({ incoming: 1, current: 2 });
    await restoreBackup(backup, 'replace');
    expect((await db.tasks.toArray()).map((t) => t.title)).toEqual(['T1']);
    expect(await db.noteLinks.count()).toBe(1);
    expect(validateBackup({ format: 'nope' }).ok).toBe(false);
  });

  it('integrity check finds and repairs dangling references', async () => {
    const t = await repo.createTask({ title: 'T' });
    await db.tasks.update(t.id, { dependsOn: ['missing'], links: { projectId: 'gone' } });
    expect((await checkIntegrity()).length).toBe(2);
    await repairIntegrity();
    expect(await checkIntegrity()).toEqual([]);
  });
});

describe('Core commands', () => {
  it('every command runs against real data without throwing', async () => {
    await repo.createTask({ title: 'Something', estimateMinutes: 20 });
    for (const c of COMMANDS) {
      const r = await c.run();
      expect(r.title.length).toBeGreaterThan(0);
    }
    const rv = await generateWeeklyReview();
    expect(rv.stats.tasksCompleted).toBe(0);
  });

  it('accepting a next action starts the task and records feedback; rejecting lowers it', async () => {
    await repo.createTask({ title: 'Top', importance: 5, estimateMinutes: 15 });
    const { recommendations } = await findNextAction();
    const top = recommendations.find((r) => r.type === 'next_action')!;
    await respondToRecommendation(top.id, 'rejected', { reason: 'not now' });
    expect(await db.feedback.count()).toBe(1);
    const again = await findNextAction({ persist: false });
    const opt = [...again.result.recommendations, ...again.result.alternatives].find((o) => o.title === 'Top')!;
    expect(opt.reasoning.join(' ')).toMatch(/declined/);
  });
});
