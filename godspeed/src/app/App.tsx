import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { currentWorkspace } from '@/db/db';
import { cachedPrefs } from '@/db/repo/base';
import { Shell } from './Shell';
import { CommandCentre } from '@/modules/command/CommandCentre';
import { NotFound } from './NotFound';
import { usePrefs } from '@/hooks/data';
import { applyTheme } from './boot';

const Planner = lazy(() => import('@/modules/planner/Planner').then((m) => ({ default: m.Planner })));
const Objectives = lazy(() => import('@/modules/objectives/Objectives').then((m) => ({ default: m.Objectives })));
const SkillTrees = lazy(() => import('@/modules/skills/SkillTrees').then((m) => ({ default: m.SkillTrees })));
const Projects = lazy(() => import('@/modules/projects/Projects').then((m) => ({ default: m.Projects })));
const Academics = lazy(() => import('@/modules/academics/Academics').then((m) => ({ default: m.Academics })));
const Athletics = lazy(() => import('@/modules/athletics/Athletics').then((m) => ({ default: m.Athletics })));
const Knowledge = lazy(() => import('@/modules/knowledge/Knowledge').then((m) => ({ default: m.Knowledge })));
const Journal = lazy(() => import('@/modules/journal/Journal').then((m) => ({ default: m.Journal })));
const Automation = lazy(() => import('@/modules/automation/Automation').then((m) => ({ default: m.Automation })));
const Analytics = lazy(() => import('@/modules/analytics/Analytics').then((m) => ({ default: m.Analytics })));
const Settings = lazy(() => import('@/modules/settings/Settings').then((m) => ({ default: m.Settings })));
const Onboarding = lazy(() => import('@/modules/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })));
const Core = lazy(() => import('@/modules/core/Core').then((m) => ({ default: m.Core })));

export function App() {
  const prefs = usePrefs();
  useEffect(() => {
    if (prefs) applyTheme(prefs.theme);
  }, [prefs]);
  return (
    <HashRouter>
      <OnboardingGate onboarded={prefs ? prefs.onboardingComplete : true} />
        <Routes>
          <Route path="onboarding" element={<Suspense fallback={null}><Onboarding /></Suspense>} />
          <Route element={<Shell />}>
            <Route index element={<CommandCentre />} />
            <Route path="planner" element={<Planner />} />
            <Route path="core" element={<Core />} />
            <Route path="objectives" element={<Objectives />} />
            <Route path="skills" element={<SkillTrees />} />
            <Route path="projects" element={<Projects />} />
            <Route path="academics" element={<Academics />} />
            <Route path="athletics" element={<Athletics />} />
            <Route path="knowledge" element={<Knowledge />} />
            <Route path="knowledge/:id" element={<Knowledge />} />
            <Route path="journal" element={<Journal />} />
            <Route path="automation" element={<Automation />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
    </HashRouter>
  );
}

/** New people land in guided setup once; the example workspace never redirects. */
function OnboardingGate({ onboarded }: { onboarded: boolean }) {
  const location = useLocation();
  if (onboarded || cachedPrefs()?.onboardingComplete || currentWorkspace() === 'example' || location.pathname === '/onboarding') return null;
  return <Navigate to="/onboarding" replace />;
}
