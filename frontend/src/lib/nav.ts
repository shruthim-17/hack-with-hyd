import {
  Activity,
  BarChart3,
  Brain,
  Flame,
  LayoutGrid,
  MonitorPlay,
  Search,
  Settings,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import type { Permission } from '@phoenix/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: Permission;
  /** Shown in the mobile bottom bar (max 5). */
  mobile?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutGrid, mobile: true },
  { to: '/monitoring', label: 'Live monitoring', icon: Activity, mobile: true },
  { to: '/incidents', label: 'Incidents', icon: Flame, mobile: true },
  { to: '/investigation', label: 'AI investigation', icon: Search },
  { to: '/memory', label: 'AI memory', icon: Brain, permission: 'memory:read', mobile: true },
  { to: '/self-healing', label: 'Self-healing', icon: ShieldCheck },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings, mobile: true },
  { to: '/stage', label: 'Stage mode', icon: MonitorPlay },
];
