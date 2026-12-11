import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'
import type { RouteId } from '@/state/store'

export interface TabItem {
  id: RouteId
  label: string
  icon: ReactNode
}

export function Tabs({
  items,
  active,
  onSelect,
  className,
}: {
  items: readonly TabItem[]
  active: RouteId
  onSelect: (id: RouteId) => void
  className?: string
}) {
  return (
    <nav aria-label="Primary" className={cx('flex items-stretch', className)}>
      {items.map((item) => {
        const isActive = item.id === active
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={cx(
              'relative flex h-12 items-center gap-2 px-3 text-sm font-medium transition-colors duration-150',
              isActive ? 'text-ink' : 'text-ink-dim hover:text-ink-muted',
            )}
          >
            <span className={cx('transition-colors', isActive ? 'text-cyan' : 'text-ink-faint')}>
              {item.icon}
            </span>
            <span className="whitespace-nowrap">{item.label}</span>
            <span
              aria-hidden="true"
              className={cx(
                'absolute inset-x-2 bottom-0 h-[2px] rounded-full transition-opacity duration-150',
                isActive ? 'bg-cyan opacity-90' : 'opacity-0',
              )}
            />
          </button>
        )
      })}
    </nav>
  )
}
