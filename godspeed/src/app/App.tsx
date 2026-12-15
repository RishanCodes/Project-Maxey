import { HashRouter, Route, Routes } from 'react-router-dom';
import { lazy, useEffect } from 'react';
import { Shell } from './Shell';
import { CommandCentre } from '@/modules/command/CommandCentre';
import { NotFound } from './NotFound';
import { usePrefs } from '@/hooks/data';
import { applyTheme } from './boot';

const Planner = lazy(() => import('@/modules/planner/Planner').then((m) => ({ default: m.Planner })));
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
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
    </HashRouter>
  );
}
