import { HashRouter, Route, Routes } from 'react-router-dom';
import { lazy, useEffect } from 'react';
import { Shell } from './Shell';
import { CommandCentre } from '@/modules/command/CommandCentre';
import { NotFound } from './NotFound';
import { usePrefs } from '@/hooks/data';
import { applyTheme } from './boot';

const Planner = lazy(() => import('@/modules/planner/Planner').then((m) => ({ default: m.Planner })));
const Objectives = lazy(() => import('@/modules/objectives/Objectives').then((m) => ({ default: m.Objectives })));
const SkillTrees = lazy(() => import('@/modules/skills/SkillTrees').then((m) => ({ default: m.SkillTrees })));
const Projects = lazy(() => import('@/modules/projects/Projects').then((m) => ({ default: m.Projects })));
const Core = lazy(() => import('@/modules/core/Core').then((m) => ({ default: m.Core })));

export function App() {
  const prefs = usePrefs();
  useEffect(() => {
    if (prefs) applyTheme(prefs.theme);
  }, [prefs]);
  return (
    <HashRouter>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<CommandCentre />} />
            <Route path="planner" element={<Planner />} />
            <Route path="core" element={<Core />} />
            <Route path="objectives" element={<Objectives />} />
            <Route path="skills" element={<SkillTrees />} />
            <Route path="projects" element={<Projects />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
    </HashRouter>
  );
}
