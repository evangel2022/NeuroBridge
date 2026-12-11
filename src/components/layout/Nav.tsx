import {
  Activity,
  Brain,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  MapPin,
  Settings2,
} from 'lucide-react'
import { Tabs, type TabItem } from '@/components/ui/Tabs'
import type { RouteId } from '@/state/store'

export const ROUTES: readonly TabItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={15} strokeWidth={1.75} /> },
  { id: 'braintwin', label: 'BrainTwin Studio', icon: <Brain size={15} strokeWidth={1.75} /> },
  { id: 'signal-lab', label: 'Signal Lab', icon: <Activity size={15} strokeWidth={1.75} /> },
  { id: 'frequency', label: 'Frequency', icon: <Gauge size={15} strokeWidth={1.75} /> },
  { id: 'electrodes', label: 'Electrodes', icon: <MapPin size={15} strokeWidth={1.75} /> },
  { id: 'experiments', label: 'Experiments', icon: <FlaskConical size={15} strokeWidth={1.75} /> },
  { id: 'settings', label: 'Settings', icon: <Settings2 size={15} strokeWidth={1.75} /> },
]

export const ROUTE_TITLES: Record<RouteId, string> = {
  dashboard: 'Dashboard',
  braintwin: 'BrainTwin Studio',
  'signal-lab': 'Signal Lab',
  frequency: 'Frequency Analysis',
  electrodes: 'Electrode Explorer',
  experiments: 'Experiment Center',
  settings: 'Settings',
}

export function AppNav({ active, onSelect }: { active: RouteId; onSelect: (id: RouteId) => void }) {
  return <Tabs items={ROUTES} active={active} onSelect={onSelect} className="-mb-px" />
}
