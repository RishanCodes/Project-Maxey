/**
 * Optional example data. It is only ever written to the separate example database
 * (`godspeed-os-example`), never to your real workspace, and is clearly labelled in the UI.
 */
import { db, DEMO_DB_NAME } from './db';
import * as repo from './repo';
import { withEventsMuted } from '@/core/events';
import { saveRule } from '@/core/automationRuntime';
import { ruleTemplates } from '@/core/engines/automation';
import { uid } from '@/lib/id';
import { addDays, atTime, localDate, startOfWeek } from '@/lib/time';
import { deleteEverything } from './backup';

export async function seedExampleData(now = new Date()): Promise<void> {
  if (db.name !== DEMO_DB_NAME) throw new Error('Example data can only be loaded into the example workspace.');
  await deleteEverything();
  await withEventsMuted(async () => {
    const day = (n: number, hhmm = '12:00') => atTime(localDate(addDays(now, n)), hhmm);
    const iso = (n: number, hhmm = '12:00') => day(n, hhmm).toISOString();
    const monday = startOfWeek(now);

    await repo.updatePrefs({ name: '', onboardingComplete: true, categories: ['Personal', 'School', 'Athletics', 'Projects', 'Health', 'Mathematics', 'Chemistry', 'English'] });

    // Calendar: school, practice, a game, a flexible study block.
    await repo.createEvent({ title: 'School', kind: 'class', start: atTime(localDate(addDays(monday, -21)), '08:15').toISOString(), end: atTime(localDate(addDays(monday, -21)), '15:00').toISOString(), recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5], until: null }, category: 'School' }, { silent: true });
    await repo.createEvent({ title: 'Team practice', kind: 'practice', start: atTime(localDate(addDays(monday, -20)), '16:00').toISOString(), end: atTime(localDate(addDays(monday, -20)), '18:00').toISOString(), recurrence: { freq: 'weekly', interval: 1, weekdays: [2, 4], until: null }, category: 'Athletics' }, { silent: true });
    await repo.createEvent({ title: 'Game vs Westbrook', kind: 'game', start: iso(5, '18:00'), end: iso(5, '20:00'), category: 'Athletics', location: 'Home gym' }, { silent: true });
    await repo.createEvent({ title: 'Study block', kind: 'block', flexible: true, start: atTime(localDate(addDays(monday, -14)), '19:30').toISOString(), end: atTime(localDate(addDays(monday, -14)), '21:00').toISOString(), recurrence: { freq: 'weekly', interval: 1, weekdays: [0, 1, 3], until: null }, category: 'Mathematics' }, { silent: true });

    // Academics
    const math = await repo.createSubject({ name: 'Mathematics', code: 'MATH 201', color: '#69AAFF', teacher: 'Room 204', weights: [{ id: uid(), category: 'Homework', weight: 30 }, { id: uid(), category: 'Exams', weight: 70 }], targetPercent: 85 });
    const chem = await repo.createSubject({ name: 'Chemistry', code: 'CHEM 110', color: '#4FD1A5', weights: [{ id: uid(), category: 'Labs', weight: 40 }, { id: uid(), category: 'Exams', weight: 60 }], targetPercent: 80 });
    const eng = await repo.createSubject({ name: 'English', code: 'ENG 150', color: '#A48BFF', weights: [{ id: uid(), category: 'Essays', weight: 60 }, { id: uid(), category: 'Participation', weight: 40 }], targetPercent: 85 });
    const hw1 = await repo.createAcademicRecord({ subjectId: math.id, type: 'assignment', title: 'Derivatives problem set', gradeCategory: 'Homework', dueAt: iso(-12, '23:59'), status: 'graded', score: 18, maxScore: 20 });
    await repo.createAcademicRecord({ subjectId: math.id, type: 'quiz', title: 'Limits quiz', gradeCategory: 'Exams', dueAt: iso(-9, '10:00'), status: 'graded', score: 41, maxScore: 50 });
    const calc = await repo.createAcademicRecord({ subjectId: math.id, type: 'exam', title: 'Calculus midterm', gradeCategory: 'Exams', dueAt: iso(4, '09:00'), estimateMinutes: 300, difficulty: 4 });
    const lab = await repo.createAcademicRecord({ subjectId: chem.id, type: 'lab', title: 'Titration lab report', gradeCategory: 'Labs', dueAt: iso(2, '23:59'), estimateMinutes: 120, difficulty: 3 });
    await repo.createAcademicRecord({ subjectId: chem.id, type: 'lab', title: 'Reaction rates lab', gradeCategory: 'Labs', dueAt: iso(-6, '23:59'), status: 'graded', score: 34, maxScore: 40 });
    await repo.createAcademicRecord({ subjectId: eng.id, type: 'assignment', title: 'Character analysis essay', gradeCategory: 'Essays', dueAt: iso(9, '23:59'), estimateMinutes: 240, difficulty: 3 });
    await repo.createAcademicRecord({ subjectId: eng.id, type: 'assignment', title: 'Poetry response', gradeCategory: 'Essays', dueAt: iso(-4, '23:59'), status: 'graded', score: 88, maxScore: 100 });
    void hw1;

    // Objectives
    const goal = await repo.createGoal({ title: 'Earn a starting spot on varsity', category: 'Athletics', importance: 5, targetDate: localDate(addDays(now, 90)), description: 'Become a reliable two-way guard by the start of the season.' });
    const o1 = await repo.createObjective({ goalId: goal.id, title: 'Become a confident ball handler', weight: 2 });
    const o2 = await repo.createObjective({ goalId: goal.id, title: 'Raise free-throw percentage to 80%', weight: 1 });
    const goal2 = await repo.createGoal({ title: 'Finish the semester with an A average', category: 'School', importance: 4, targetDate: localDate(addDays(now, 60)) });
    const o3 = await repo.createObjective({ goalId: goal2.id, title: 'Ace the calculus midterm', weight: 2 });
    const goal3 = await repo.createGoal({ title: 'Launch my personal website', category: 'Projects', importance: 3, targetDate: localDate(addDays(now, 45)) });

    // Skill tree
    const tree = await repo.createSkillTree({ title: 'Ball handling', domain: 'athletic', category: 'Athletics', useRanks: true, description: 'From stationary control to live-game creation.' });
    const n = async (title: string, x: number, y: number, req: { text: string; type: 'assessment' | 'practice' | 'checklist'; target: number }[], description = '') =>
      repo.createSkillNode({ treeId: tree.id, title, description, position: { x, y }, requirements: req.map((r) => ({ ...r, id: uid(), met: false, evidence: '' })) }, { silent: true });
    const s1 = await n('Stationary pound dribble', 250, 0, [{ text: '60 s each hand, eyes up, no losses', type: 'assessment', target: 75 }], 'Hard, low dribble with either hand.');
    const s2 = await n('Crossover', 80, 140, [{ text: 'Crossover series at game speed', type: 'assessment', target: 75 }, { text: 'Practice time', type: 'practice', target: 240 }]);
    const s3 = await n('Between the legs', 420, 140, [{ text: 'Practice time', type: 'practice', target: 240 }, { text: 'Assessment', type: 'assessment', target: 75 }]);
    const s4 = await n('Two-ball combos', 250, 280, [{ text: 'Two-ball routine without losses', type: 'assessment', target: 80 }]);
    const s5 = await n('Hesitation into drive', 80, 420, [{ text: 'Use it successfully in 3 games', type: 'checklist', target: 1 }]);
    const s6 = await n('Pressure break vs full court', 420, 420, [{ text: 'Coach sign-off in scrimmage', type: 'checklist', target: 1 }]);
    await repo.addSkillDependency(tree.id, s1.id, s2.id);
    await repo.addSkillDependency(tree.id, s1.id, s3.id);
    await repo.addSkillDependency(tree.id, s2.id, s4.id);
    await repo.addSkillDependency(tree.id, s3.id, s4.id);
    await repo.addSkillDependency(tree.id, s4.id, s5.id);
    await repo.addSkillDependency(tree.id, s4.id, s6.id);
    await repo.setSkillState(s1.id, 'learning');
    await repo.recordAssessment({ nodeId: s1.id, score: 82, assessor: 'Coach', date: localDate(addDays(now, -10)), rank: 'B' });
    await repo.setSkillState(s1.id, 'mastered', 'Passed assessment (82)');
    await repo.setSkillState(s2.id, 'practicing');
    await repo.addPracticeMinutes(s2.id, 180);
    await repo.setSkillState(s3.id, 'learning');
    await repo.addPracticeMinutes(s3.id, 60);
    await repo.updateGoal(goal.id, { linkedSkillTreeIds: [tree.id] }, { silent: true });

    const m1 = await repo.createMilestone({ objectiveId: o1.id, title: 'Master the crossover', criteria: { type: 'skill', skillNodeId: s2.id, targetState: 'mastered' }, weight: 2 });
    const m2 = await repo.createMilestone({ objectiveId: o1.id, title: 'Two-ball routine 4× per week', criteria: { type: 'tasks' }, dependsOn: [m1.id] });
    const m3 = await repo.createMilestone({ objectiveId: o2.id, title: 'Free throws in practice', criteria: { type: 'metric', unit: '%', startValue: 64, targetValue: 80, currentValue: 71 } });
    const m4 = await repo.createMilestone({ objectiveId: o3.id, title: 'Score 85%+ on the midterm', criteria: { type: 'academic', academicRecordId: calc.id, targetPercent: 85 } });
    const m5 = await repo.createMilestone({ objectiveId: o3.id, title: 'Work through every practice problem', criteria: { type: 'tasks' } });
    void m2;
    void m4;

    // Project
    const site = await repo.createProject({ title: 'Personal website', category: 'Projects', color: '#A48BFF', goalId: goal3.id, deadline: localDate(addDays(now, 45)), description: 'Portfolio with highlight reel and writing.', phases: [{ id: uid(), name: 'Design', status: 'done', start: null, end: null }, { id: uid(), name: 'Build', status: 'active', start: null, end: null }, { id: uid(), name: 'Launch', status: 'pending', start: null, end: null }] });
    const f1 = await repo.createProjectItem({ projectId: site.id, type: 'feature', title: 'Highlight reel page', priority: 4, phaseId: site.phases[1].id });
    await repo.createProjectItem({ projectId: site.id, type: 'feature', title: 'Contact form', priority: 2, phaseId: site.phases[2].id });
    await repo.createProjectItem({ projectId: site.id, type: 'bug', title: 'Nav overlaps logo on small phones', severity: 'medium', priority: 3 });
    await repo.createProjectItem({ projectId: site.id, type: 'backlog', title: 'Dark/light theme toggle', priority: 1 });
    const robotics = await repo.createProject({ title: 'Robotics club scouting app', category: 'Projects', color: '#F5B85B', status: 'active' });
    await db.projects.update(robotics.id, { lastActivityAt: iso(-19) });

    // Past completed work (real history for learning, analytics and insights).
    const history: [string, string, string, number, number, number, Partial<Parameters<typeof repo.createTask>[0]>?][] = [
      ['Derivatives problem set', 'Mathematics', 'study', 30, 44, -13],
      ['Limits review', 'Mathematics', 'study', 30, 41, -10],
      ['Chain rule practice', 'Mathematics', 'study', 30, 38, -8],
      ['Related rates worksheet', 'Mathematics', 'study', 30, 46, -6],
      ['Optimization problems', 'Mathematics', 'study', 30, 43, -3],
      ['Integration intro', 'Mathematics', 'study', 30, 40, -1],
      ['Reaction rates lab write-up', 'Chemistry', 'task', 60, 65, -7],
      ['Read chapter 7', 'English', 'task', 40, 35, -5],
      ['Poetry response draft', 'English', 'task', 60, 70, -5],
      ['Wireframe home page', 'Projects', 'feature', 90, 120, -16],
      ['Pick colour palette', 'Projects', 'task', 30, 25, -15],
      ['Clean room', 'Personal', 'task', 20, 25, -2],
      ['Form shooting: 100 makes', 'Athletics', 'training', 30, 35, -4],
      ['Ball-handling routine', 'Athletics', 'training', 25, 25, -3],
      ['Ball-handling routine', 'Athletics', 'training', 25, 30, -1],
    ];
    for (const [title, category, kind, est, act, d] of history) {
      const links: Record<string, string> = {};
      if (category === 'Projects' && title !== 'Clean room') links.projectId = site.id;
      if (category === 'Mathematics') Object.assign(links, { subjectId: math.id });
      if (title.startsWith('Ball-handling')) links.skillNodeId = s2.id;
      const t = await repo.createTask({ title, category, kind: kind as never, estimateMinutes: est, importance: 3, status: 'todo', links, scheduledStart: iso(d, '19:00'), scheduledEnd: new Date(day(d, '19:00').getTime() + est * 60000).toISOString() }, { silent: true, now: day(d - 2, '09:00') });
      await repo.completeTask(t.id, { actualMinutes: act }, { now: day(d, d % 2 ? '20:10' : '19:40'), silent: true });
    }

    // Open work, with dependencies, deadlines and links.
    const t = (input: Parameters<typeof repo.createTask>[0]) => repo.createTask({ status: 'todo', ...input }, { silent: true, now: addDays(now, -3) });
    const outline = await t({ title: 'Outline lab report sections', category: 'Chemistry', estimateMinutes: 20, importance: 3, deadline: iso(1, '20:00'), links: { subjectId: chem.id, academicRecordId: lab.id }, kind: 'study' });
    await t({ title: 'Write titration lab report', category: 'Chemistry', estimateMinutes: 90, importance: 4, deadline: lab.dueAt, dependsOn: [outline.id], links: { subjectId: chem.id, academicRecordId: lab.id }, kind: 'study' });
    await t({ title: 'Midterm practice exam A', category: 'Mathematics', estimateMinutes: 60, importance: 5, deadline: calc.dueAt, links: { subjectId: math.id, academicRecordId: calc.id, milestoneId: m5.id }, kind: 'study', energy: 'high' });
    await t({ title: 'Review integration rules', category: 'Mathematics', estimateMinutes: 45, importance: 4, deadline: calc.dueAt, links: { subjectId: math.id, academicRecordId: calc.id, milestoneId: m5.id }, kind: 'study' });
    await t({ title: 'Two-ball routine', category: 'Athletics', estimateMinutes: 25, importance: 4, kind: 'training', links: { milestoneId: m2.id, skillNodeId: s4.id }, energy: 'high' });
    await t({ title: 'Free-throw ladder (50 shots)', category: 'Athletics', estimateMinutes: 25, importance: 3, kind: 'training', links: { milestoneId: m3.id }, energy: 'medium' });
    const hero = await t({ title: 'Build highlight reel page', category: 'Projects', estimateMinutes: 120, importance: 3, links: { projectId: site.id, projectItemId: f1.id }, kind: 'feature', deadline: iso(12, '20:00') });
    await t({ title: 'Export game clips', category: 'Projects', estimateMinutes: 45, importance: 3, links: { projectId: site.id, projectItemId: f1.id }, kind: 'task' }).then((c) => repo.updateTask(hero.id, { dependsOn: [c.id] }, { silent: true }));
    await t({ title: 'Fix nav overlap on small phones', category: 'Projects', estimateMinutes: 30, importance: 2, links: { projectId: site.id }, kind: 'bug' });
    await t({ title: 'Essay: pick three key scenes', category: 'English', estimateMinutes: 40, importance: 3, deadline: iso(6, '21:00'), kind: 'study' });
    await t({ title: 'Email coach about film session', category: 'Athletics', estimateMinutes: 10, importance: 2, energy: 'low' });
    await t({ title: 'Renew library books', category: 'Personal', estimateMinutes: 15, importance: 2, deadline: iso(-1, '17:00'), energy: 'low' });
    await repo.createTask({ title: 'Look into summer camps', status: 'inbox', category: 'Athletics' }, { silent: true });
    await repo.createRoutine({ title: 'Evening stretch', category: 'Health', durationMinutes: 15, preferredTime: '21:30', energy: 'low', importance: 3, recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } });

    // Athletics history: 4 weeks.
    for (let w = 4; w >= 0; w--) {
      for (const [dow, type, title, dur, rpe] of [[2, 'practice', 'Team practice', 120, 6], [4, 'practice', 'Team practice', 120, 7], [1, 'skills', 'Ball-handling + shooting', 45, 5], [6, 'conditioning', 'Sprint intervals', 30, 8]] as const) {
        const d = addDays(monday, -7 * w + ((dow + 6) % 7));
        if (d > now) continue;
        await repo.logAthleticSession({ date: localDate(d), type, title, durationMinutes: dur, intensity: rpe + (w === 0 && type === 'practice' ? 1 : 0), focus: type === 'skills' ? ['Ball handling', 'Shooting'] : [], skillNodeIds: type === 'skills' ? [s2.id] : [], coachFeedback: w === 1 && type === 'practice' ? 'Keep your head up on the crossover.' : '', reflection: '' }, { now: d });
      }
    }
    for (const [d, opp, ts, os, stats] of [[-17, 'Lincoln', 54, 49, { pts: 8, reb: 3, ast: 4, stl: 1, blk: 0, tov: 3, fgm: 3, fga: 8, tpm: 1, tpa: 3, ftm: 1, fta: 2 }], [-10, 'Riverside', 61, 66, { pts: 11, reb: 2, ast: 5, stl: 2, blk: 0, tov: 2, fgm: 4, fga: 9, tpm: 1, tpa: 4, ftm: 2, fta: 3 }], [-3, 'Oak Valley', 58, 52, { pts: 14, reb: 4, ast: 6, stl: 1, blk: 1, tov: 2, fgm: 5, fga: 10, tpm: 2, tpa: 4, ftm: 2, fta: 2 }]] as const) {
      await repo.logGame({ date: localDate(addDays(now, d)), opponent: opp, competition: 'League', teamScore: ts, opponentScore: os, minutes: 22, stats: { ...stats } }, { now: addDays(now, d) });
    }
    for (let i = 6; i >= 0; i--) await repo.saveRecoveryCheckin({ date: localDate(addDays(now, -i)), sleepHours: [7.5, 8, 6.5, 7, 8.5, 7, 6.75][i], sleepQuality: [4, 4, 3, 3, 5, 4, 3][i] as 3, soreness: [2, 3, 2, 4, 2, 2, 3][i] as 2, energy: [4, 3, 3, 3, 4, 4, 3][i] as 3, pain: false });

    // Knowledge + journal
    await repo.createNote({ title: 'Calculus formula sheet', folder: 'School/Math', tags: ['calculus', 'exam'], pinned: true, body: '## Derivatives\n- d/dx xⁿ = n·xⁿ⁻¹\n- Chain rule: (f∘g)′ = f′(g)·g′\n\n## Integrals\n- ∫ xⁿ dx = xⁿ⁺¹/(n+1) + C\n\nSee also [[Study techniques]].', refs: [{ type: 'subject', id: math.id }] });
    await repo.createNote({ title: 'Study techniques', folder: 'School', tags: ['learning'], body: 'Spaced repetition and practice testing beat re-reading.\n\n- Mix problem types\n- Test yourself before looking at answers', type: 'resource', url: '' });
    await repo.createNote({ title: 'Crossover cues', folder: 'Athletics', tags: ['basketball', 'ball-handling'], body: 'Low and wide. Sell the first step. Eyes up.\n\nLinked skill: [[Ball handling plan]]', refs: [{ type: 'skillNode', id: s2.id }] });
    await repo.createNote({ title: 'Ball handling plan', folder: 'Athletics', tags: ['basketball'], body: '4× per week, 25 min. Track losses per set.' });
    await repo.createNote({ title: 'App idea: shot tracker', type: 'idea', folder: 'Inbox', tags: ['idea'], body: 'Phone on tripod, count makes automatically?' });
    await repo.saveJournalEntry({ date: localDate(addDays(now, -1)), type: 'daily', title: 'Good practice', prompts: [{ prompt: 'What went well today?', answer: 'Crossover felt smoother in the 3-on-3 drill.' }, { prompt: 'What will I focus on tomorrow?', answer: 'Midterm practice problems.' }], tags: ['basketball'], refs: [{ type: 'goal', id: goal.id }] });
    await repo.saveJournalEntry({ date: localDate(addDays(now, -3)), type: 'achievement', title: 'Career-high 14 points', body: 'Won against Oak Valley.', tags: ['games'] });

    // Automations from templates.
    for (const r of ruleTemplates().slice(0, 4)) await saveRule(r);

    await repo.syncMilestones({ now, silent: true });
  });
}
