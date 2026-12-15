import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Toast {
  id: number;
  title: string;
  body?: string;
  tone: 'info' | 'success' | 'error';
}

interface UIState {
  sidebarCollapsed: boolean;
  paletteOpen: boolean;
  captureOpen: boolean;
  moreOpen: boolean;
  toasts: Toast[];
  timer: { taskId: string; start: string } | null;
  taskEditor: { id: string | null; defaults?: Record<string, unknown> } | null;
  toggleSidebar: () => void;
  setPalette: (o: boolean) => void;
  setCapture: (o: boolean) => void;
  setMore: (o: boolean) => void;
  toast: (t: Omit<Toast, 'id' | 'tone'> & { tone?: Toast['tone'] }) => void;
  dismiss: (id: number) => void;
  setTimer: (t: UIState['timer']) => void;
  openTask: (id: string | null, defaults?: Record<string, unknown>) => void;
  closeTask: () => void;
}

let toastId = 0;

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      paletteOpen: false,
      captureOpen: false,
      moreOpen: false,
      toasts: [],
      timer: null,
      taskEditor: null,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setPalette: (o) => set({ paletteOpen: o }),
      setCapture: (o) => set({ captureOpen: o }),
      setMore: (o) => set({ moreOpen: o }),
      toast: (t) => {
        const id = ++toastId;
        set((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone: 'info', ...t }] }));
        setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), t.tone === 'error' ? 7000 : 4000);
      },
      dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
      setTimer: (timer) => set({ timer }),
      openTask: (id, defaults) => set({ taskEditor: { id, defaults } }),
      closeTask: () => set({ taskEditor: null }),
    }),
    { name: 'godspeed.ui', partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed, timer: s.timer }) },
  ),
);

/** Runs an async action, showing a success toast or the error message. */
export async function act<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (success) useUI.getState().toast({ title: success, tone: 'success' });
    return r;
  } catch (e) {
    useUI.getState().toast({ title: 'Couldn’t do that', body: (e as Error).message, tone: 'error' });
    return undefined;
  }
}
