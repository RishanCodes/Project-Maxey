import { HashRouter, Route, Routes } from 'react-router-dom';
import { Shell } from './Shell';
import { CommandCentre } from '@/modules/command/CommandCentre';
import { NotFound } from './NotFound';
import { usePrefs } from '@/hooks/data';
import { useEffect } from 'react';
import { applyTheme } from './boot';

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
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
