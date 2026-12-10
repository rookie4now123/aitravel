import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import '../i18n'
import AccountMemoryPanel from '../components/memory/AccountMemoryPanel'
import AgentObservabilityPanel from '../components/memory/AgentObservabilityPanel'
import type { GuestMemoryItem } from '../types'
import { runDirectionalPaneTransition } from '../utils/motion'

type Props = {
  active: boolean
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  onSwitchAccount: (userId: string | null) => void
  onUpdateGuestMemories: (items: GuestMemoryItem[]) => void
  onMemberMemoryCountChange: (count: number) => void
}

function MemoryTabButton({
  value,
  label,
  onClick,
}: {
  value: 'profile' | 'metrics'
  label: string
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(value)

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={isActive}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 rounded-full px-5 py-2 text-sm font-medium transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'text-[var(--miro-on-primary)]'
          : 'text-[var(--miro-steel)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      {label}
    </button>
  )
}

export default function MemoryMetrics({
  active,
  activeUserId,
  guestMemories,
  onSwitchAccount,
  onUpdateGuestMemories,
  onMemberMemoryCountChange,
}: Props) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<'profile' | 'metrics'>('profile')
  const subtabPaneRef = useRef<HTMLDivElement | null>(null)
  const activeTabRef = useRef<'profile' | 'metrics'>('profile')
  activeTabRef.current = activeTab

  function switchTab(nextTab: 'profile' | 'metrics') {
    if (nextTab === activeTabRef.current) {
      return
    }
    const direction: -1 | 1 = nextTab === 'metrics' ? 1 : -1
    runDirectionalPaneTransition({
      direction,
      target: 'subtab',
      paneElement: subtabPaneRef.current,
      update: () => setActiveTab(nextTab),
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[var(--miro-hairline-soft)]">
        <SegmentedPillGroup
          value={activeTab}
          role="tablist"
          aria-label="Preferences and metrics view"
          className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1"
          pillClassName="bg-[var(--miro-primary)]"
        >
          <MemoryTabButton
            value="profile"
            label={`👤 ${t('memory.profileTab')}`}
            onClick={() => switchTab('profile')}
          />
          <MemoryTabButton
            value="metrics"
            label={`📊 ${t('memory.metricsTab')}`}
            onClick={() => switchTab('metrics')}
          />
        </SegmentedPillGroup>
        <span className="text-xs font-medium text-[var(--miro-slate)]">
          {activeTab === 'profile'
            ? 'Manage travel preferences & identity mode'
            : 'Internal LLM & tool execution telemetry'}
        </span>
      </div>

      <div className="overflow-x-clip">
        <div ref={subtabPaneRef} className="miro-subtab-pane">
          {activeTab === 'profile' ? (
            <AccountMemoryPanel
              active={active}
              activeUserId={activeUserId}
              guestMemories={guestMemories}
              onSwitchAccount={onSwitchAccount}
              onUpdateGuestMemories={onUpdateGuestMemories}
              onMemberMemoryCountChange={onMemberMemoryCountChange}
            />
          ) : (
            <AgentObservabilityPanel active={active} />
          )}
        </div>
      </div>
    </div>
  )
}
