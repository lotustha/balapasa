import {
  AlertTriangle, Bell, Bike, CheckCircle2, Circle, ClipboardList, MapPin, Package, PackageCheck,
  Repeat, Send, Store, Truck, Undo2, Warehouse, XCircle,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { StatusIconName } from '@/lib/pnd-status-labels'

// A courier status's icon in the Marketplace layout, in place of the emoji Classic pages print.
// Decorative: the status's words are always printed beside it. No hooks.

const ICONS: Record<StatusIconName, LucideIcon> = {
  clipboard: ClipboardList, alert: AlertTriangle, check: CheckCircle2, truck: Truck, warehouse: Warehouse,
  package: Package, pin: MapPin, send: Send, store: Store, bike: Bike, bell: Bell, repeat: Repeat,
  x: XCircle, delivered: PackageCheck, return: Undo2, dot: Circle,
}

export default function CourierIcon({ name, size = 16 }: { name: StatusIconName; size?: number }) {
  const Icon = ICONS[name] ?? Circle
  return <Icon size={size} aria-hidden="true" />
}
