import { Activity, BarChart3, BookOpen, Brain, CalendarDays, FolderKanban, GraduationCap, LayoutDashboard, NotebookPen, Settings, Target, Workflow, Network, type LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  number: string;
  description: string;
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Command Centre', icon: LayoutDashboard, number: '01', description: 'Your day at a glance' },
  { to: '/core', label: 'GODSPEED Core', icon: Brain, number: '02', description: 'Recommendations, planning and decisions' },
  { to: '/planner', label: 'Planner', icon: CalendarDays, number: '03', description: 'Calendar, tasks and routines' },
  { to: '/objectives', label: 'Objectives', icon: Target, number: '04', description: 'Goals, objectives and milestones' },
  { to: '/skills', label: 'Skill Trees', icon: Network, number: '05', description: 'Visual skill progression' },
  { to: '/projects', label: 'Projects', icon: FolderKanban, number: '06', description: 'Boards, roadmaps and tracking' },
  { to: '/academics', label: 'Academics', icon: GraduationCap, number: '07', description: 'Subjects, grades and study' },
  { to: '/athletics', label: 'Athletics', icon: Activity, number: '08', description: 'Training, games and recovery' },
  { to: '/knowledge', label: 'Knowledge', icon: BookOpen, number: '09', description: 'Notes and resources' },
  { to: '/journal', label: 'Journal', icon: NotebookPen, number: '10', description: 'Private reflections' },
  { to: '/analytics', label: 'Analytics', icon: BarChart3, number: '11', description: 'Trends from your data' },
  { to: '/automation', label: 'Automation', icon: Workflow, number: '12', description: 'Trigger → condition → action' },
  { to: '/settings', label: 'Settings', icon: Settings, number: '13', description: 'Preferences and data' },
];

export const MOBILE_PRIMARY = ['/', '/planner', '/core'];
