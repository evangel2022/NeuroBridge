import { useMemo, useState } from 'react'
import { ChevronRight, Eye, EyeOff, Focus, Layers, Search, X } from 'lucide-react'
import { ANATOMY_GROUPS, STRUCTURES, structuresInGroup, type StructureDef } from '@/core/anatomy/structures'
import { store, useUiState } from '@/state/store'
import { cx } from '@/lib/cx'

/** Anatomy structure tree with search, hide/isolate and synchronized selection. */
export function AnatomyTree({ onSelect }: { onSelect?: (id: string) => void }) {
  const ui = useUiState()
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const groups = ANATOMY_GROUPS.map((group) => ({
      group,
      items: structuresInGroup(group).filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.fma.toLowerCase().includes(q),
      ),
    }))
    return groups.filter((g) => g.items.length > 0)
  }, [query])

  const select = (id: string) => {
    store.selectStructure(id)
    onSelect?.(id)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1.5 border-b border-line-subtle px-2.5 py-2">
        <Search size={12} className="shrink-0 text-ink-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search structures or FMA id"
          aria-label="Search anatomy structures"
          className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="text-ink-faint hover:text-ink-muted"
          >
            <X size={12} />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {filtered.length === 0 ? (
          <p className="px-2 py-6 text-center text-2xs text-ink-faint">No structures match “{query}”.</p>
        ) : (
          filtered.map(({ group, items }) => {
            const isCollapsed = collapsed[group] ?? false
            const allHidden = items.every((s) => ui.hiddenStructures.has(s.id) || (ui.isolatedStructure && ui.isolatedStructure !== s.id))
            return (
              <div key={group} className="mb-0.5">
                <div className="group flex items-center gap-1 rounded-[4px] px-1 py-1 hover:bg-surface-overlay/60">
                  <button
                    type="button"
                    onClick={() => setCollapsed((prev) => ({ ...prev, [group]: !isCollapsed }))}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                    aria-expanded={!isCollapsed}
                  >
                    <ChevronRight
                      size={11}
                      className={cx('shrink-0 text-ink-faint transition-transform', !isCollapsed && 'rotate-90')}
                    />
                    <span className="truncate text-2xs font-semibold uppercase tracking-[0.07em] text-ink-dim">
                      {group}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-faint">{items.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(ui.hiddenStructures)
                      for (const s of items) {
                        if (allHidden) next.delete(s.id)
                        else next.add(s.id)
                      }
                      store.setHiddenStructures(next)
                      if (allHidden) store.clearIsolation()
                    }}
                    aria-label={allHidden ? `Show ${group}` : `Hide ${group}`}
                    className="shrink-0 text-ink-faint opacity-0 transition-opacity hover:text-ink-muted group-hover:opacity-100"
                  >
                    {allHidden ? <EyeOff size={11} /> : <Eye size={11} />}
                  </button>
                </div>

                {!isCollapsed ? (
                  <div className="ml-1">
                    {items.map((item) => (
                      <StructureRow
                        key={item.id}
                        item={item}
                        selected={ui.selectedStructure === item.id}
                        hidden={ui.hiddenStructures.has(item.id)}
                        isolated={ui.isolatedStructure === item.id}
                        onSelect={() => select(item.id)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            )
          })
        )}
      </div>

      <div className="flex items-center justify-between gap-1 border-t border-line-subtle px-2.5 py-1.5">
        <span className="font-mono text-[10px] text-ink-faint">
          {STRUCTURES.length} structures · BodyParts3D
        </span>
        <button
          type="button"
          onClick={() => store.showAllStructures()}
          className="flex items-center gap-1 text-[10px] text-ink-dim hover:text-ink"
        >
          <Layers size={10} /> restore all
        </button>
      </div>
    </div>
  )
}

function StructureRow({
  item,
  selected,
  hidden,
  isolated,
  onSelect,
}: {
  item: StructureDef
  selected: boolean
  hidden: boolean
  isolated: boolean
  onSelect: () => void
}) {
  return (
    <div
      className={cx(
        'group flex items-center gap-1 rounded-[4px] pl-4 pr-1 transition-colors',
        selected ? 'bg-surface-hover' : 'hover:bg-surface-overlay/70',
        hidden && 'opacity-40',
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 py-[5px] text-left"
      >
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: item.color }}
        />
        <span className={cx('truncate text-xs', selected ? 'font-medium text-ink' : 'text-ink-muted')}>
          {item.name}
        </span>
        {isolated ? (
          <span className="shrink-0 rounded-full bg-cyan/15 px-1 text-[9px] font-medium text-cyan-soft">ISO</span>
        ) : null}
      </button>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={() => store.toggleIsolate(item.id)}
          aria-label={isolated ? `Stop isolating ${item.name}` : `Isolate ${item.name}`}
          className={cx('rounded p-1 hover:bg-surface-void/60', isolated ? 'text-cyan opacity-100' : 'text-ink-faint')}
        >
          <Focus size={10} />
        </button>
        <button
          type="button"
          onClick={() => store.toggleHidden(item.id)}
          aria-label={hidden ? `Show ${item.name}` : `Hide ${item.name}`}
          className="rounded p-1 text-ink-faint hover:bg-surface-void/60 hover:text-ink-muted"
        >
          {hidden ? <EyeOff size={10} /> : <Eye size={10} />}
        </button>
      </div>
    </div>
  )
}
