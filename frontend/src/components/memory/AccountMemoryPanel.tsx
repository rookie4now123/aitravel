import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import '../../i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  addUserMemory,
  clearUserMemories,
  deleteUserMemory,
  extractApiErrorMessage,
  listUserMemories,
} from '../../services/api'
import { useCompactReflow } from '../../utils/useCompactReflow'
import type {
  GuestMemoryItem,
  MemoryCategory,
  UserMemoryItem,
} from '../../types'

const CATEGORY_STYLES: Record<string, string> = {
  dietary: 'bg-[var(--miro-coral-light)] text-[var(--miro-coral-dark)]',
  style: 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]',
  preference: 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]',
  budget: 'bg-[var(--miro-orange-light)] text-[var(--miro-orange-dark)]',
  episodic: 'bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]',
}

type Props = {
  active: boolean
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  onSwitchAccount: (userId: string | null) => void
  onUpdateGuestMemories: (items: GuestMemoryItem[]) => void
  onMemberMemoryCountChange: (count: number) => void
}

export default function AccountMemoryPanel({
  active,
  activeUserId,
  guestMemories,
  onSwitchAccount,
  onUpdateGuestMemories,
  onMemberMemoryCountChange,
}: Props) {
  const { t } = useTranslation()
  const [accountDraft, setAccountDraft] = useState(activeUserId || '')
  const [memberMemories, setMemberMemories] = useState<UserMemoryItem[]>([])
  const [memLoading, setMemLoading] = useState(false)
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference')
  const [newContent, setNewContent] = useState('')
  const [savingMem, setSavingMem] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const mountedRef = useRef(true)
  const loadRequestIdRef = useRef(0)
  const loadedUserIdRef = useRef<string | null>(null)
  const activeUserIdRef = useRef<string | null>(activeUserId)
  activeUserIdRef.current = activeUserId
  const onMemberMemoryCountChangeRef = useRef(onMemberMemoryCountChange)
  onMemberMemoryCountChangeRef.current = onMemberMemoryCountChange

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadRequestIdRef.current += 1
    }
  }, [])

  useEffect(() => {
    setAccountDraft(activeUserId || '')
    setConfirmClear(false)
    if (!activeUserId) {
      loadRequestIdRef.current += 1
      loadedUserIdRef.current = null
      setMemberMemories([])
    } else if (loadedUserIdRef.current !== activeUserId) {
      loadedUserIdRef.current = null
    }
  }, [activeUserId])

  const loadMemberMemories = useCallback(
    async (userId: string, silent = false) => {
      const requestId = ++loadRequestIdRef.current
      if (!silent) {
        setMemLoading(true)
      }
      try {
        const resp = await listUserMemories(userId)
        if (!mountedRef.current || loadRequestIdRef.current !== requestId) {
          return
        }
        loadedUserIdRef.current = userId
        setMemberMemories(resp.items)
        onMemberMemoryCountChangeRef.current(resp.total)
      } catch (error) {
        if (!mountedRef.current || loadRequestIdRef.current !== requestId) {
          return
        }
        console.error(error)
        toast.error(t('memory.loadError'))
      } finally {
        if (
          mountedRef.current &&
          loadRequestIdRef.current === requestId &&
          !silent
        ) {
          setMemLoading(false)
        }
      }
    },
    [t],
  )

  useEffect(() => {
    if (active && activeUserId) {
      void loadMemberMemories(activeUserId)
    }
  }, [active, activeUserId, loadMemberMemories])

  useEffect(() => {
    if (activeUserId && loadedUserIdRef.current === activeUserId) {
      onMemberMemoryCountChangeRef.current(memberMemories.length)
    }
  }, [activeUserId, memberMemories.length])

  async function handleAddMemory() {
    const trimmed = newContent.trim()
    if (trimmed.length < 2) {
      toast.warning(t('memory.minCharsWarning'))
      return
    }

    if (!activeUserId) {
      if (guestMemories.length >= 15) {
        toast.warning(t('memory.guestCapWarning'))
        return
      }
      const next: GuestMemoryItem[] = [
        {
          id: `guest_${Date.now()}`,
          category: newCategory,
          content: trimmed.slice(0, 300),
        },
        ...guestMemories,
      ]
      onUpdateGuestMemories(next)
      setNewContent('')
      toast.success(t('memory.guestSaved'))
      return
    }

    setSavingMem(true)
    try {
      await addUserMemory(activeUserId, {
        category: newCategory,
        content: trimmed,
      })
      setNewContent('')
      await loadMemberMemories(activeUserId, true)
      toast.success(t('memory.memberSaved', { userId: activeUserId }))
    } catch (error) {
      console.error(error)
      toast.error(extractApiErrorMessage(error, t('memory.saveError')))
    } finally {
      setSavingMem(false)
    }
  }

  async function handleDeleteMemory(memoryId: string) {
    if (!activeUserId) {
      onUpdateGuestMemories(guestMemories.filter((m) => m.id !== memoryId))
      return
    }
    const targetUserId = activeUserId
    try {
      await deleteUserMemory(targetUserId, memoryId)
      if (!mountedRef.current || activeUserIdRef.current !== targetUserId) {
        return
      }
      setMemberMemories((prev) => prev.filter((m) => m.memory_id !== memoryId))
    } catch (error) {
      console.error(error)
      toast.error(t('memory.deleteError'))
    }
  }

  async function handleClearAll() {
    if (!activeUserId) {
      onUpdateGuestMemories([])
      setConfirmClear(false)
      toast.success(t('memory.guestCleared'))
      return
    }
    try {
      await clearUserMemories(activeUserId)
      setMemberMemories([])
      onMemberMemoryCountChange(0)
      setConfirmClear(false)
      toast.success(t('memory.memberCleared', { userId: activeUserId }))
    } catch (error) {
      console.error(error)
      toast.error(t('memory.clearError'))
    }
  }

  const displayedMemories = useMemo(
    () =>
      activeUserId
        ? memberMemories.map((m) => ({
            id: m.memory_id,
            category: m.category,
            content: m.content,
          }))
        : guestMemories,
    [activeUserId, memberMemories, guestMemories],
  )

  const memoryKeys = useMemo(
    () => displayedMemories.map((m) => m.id),
    [displayedMemories],
  )

  const { setItemRef } = useCompactReflow({
    keys: memoryKeys,
    disabled: Boolean(activeUserId) && memLoading,
    resetKey: activeUserId ?? '__guest__',
    axis: 'y',
  })

  const hasMemories = displayedMemories.length > 0

  return (
    <div className="space-y-6">
      {/* Account Identity & Storage Mode Switcher */}
      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {activeUserId
                ? `${t('memory.memberMode')}: ${activeUserId}`
                : t('memory.visitorMode')}
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                activeUserId
                  ? 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                  : 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
              }`}
            >
              {activeUserId
                ? t('memory.memberBadge')
                : t('memory.visitorBadge')}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5">
          <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
            <Input
              value={accountDraft}
              onChange={(e) => setAccountDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const cleaned = accountDraft.trim()
                  if (!cleaned) {
                    toast.warning(t('memory.enterMemberSignIn'))
                    return
                  }
                  onSwitchAccount(cleaned)
                  toast.success(t('memory.switchedMember', { userId: cleaned }))
                }
              }}
              placeholder={t('memory.accountPlaceholder')}
            />
            <Button
              type="button"
              onClick={() => {
                const cleaned = accountDraft.trim()
                if (!cleaned) {
                  toast.warning(t('memory.enterUserOrVisitor'))
                  return
                }
                onSwitchAccount(cleaned)
                toast.success(t('memory.switchedMember', { userId: cleaned }))
              }}
            >
              {t('memory.switchAccount')}
            </Button>
          </div>
          {activeUserId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onSwitchAccount(null)
                toast.success(t('memory.switchedVisitor'))
              }}
            >
              {t('memory.useVisitorMode')}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Long-Term Preferences / Guest Memories */}
      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {activeUserId
                ? t('memory.memberPrefsTitle', { userId: activeUserId })
                : t('memory.visitorPrefsTitle')}
            </span>
            {hasMemories && (
              <div className="flex items-center gap-1.5">
                {confirmClear ? (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={handleClearAll}
                    >
                      {t('memory.confirmClear')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmClear(false)}
                    >
                      {t('common.cancel')}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmClear(true)}
                  >
                    {t('memory.clearAll')}
                  </Button>
                )}
              </div>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-5">
          <p className="text-xs text-[var(--miro-slate)]">
            {activeUserId
              ? t('memory.memberPrefsHint')
              : t('memory.visitorPrefsHint')}
          </p>

          {activeUserId && memLoading ? (
            <div className="py-4 text-sm text-[var(--miro-slate)]">
              {t('memory.loadingMemories')}
            </div>
          ) : displayedMemories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] p-5 text-sm text-[var(--miro-slate)]">
              {activeUserId
                ? t('memory.emptyMember', { userId: activeUserId })
                : t('memory.emptyVisitor')}
            </div>
          ) : (
            <div className="space-y-2">
              {displayedMemories.map((m) => (
                <div
                  key={m.id}
                  ref={(el) => setItemRef(m.id, el)}
                  data-memory-id={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                        CATEGORY_STYLES[m.category] || CATEGORY_STYLES.budget
                      }`}
                    >
                      {m.category}
                    </span>
                    <span className="text-sm text-[var(--miro-ink)] break-words">
                      {m.content}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleDeleteMemory(m.id)}
                  >
                    ✕
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-2">
            <div className="w-40">
              <Select
                value={newCategory}
                onValueChange={(val) => setNewCategory(val as MemoryCategory)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dietary">
                    {t('memory.categories.dietary')}
                  </SelectItem>
                  <SelectItem value="style">
                    {t('memory.categories.style')}
                  </SelectItem>
                  <SelectItem value="preference">
                    {t('memory.categories.preference')}
                  </SelectItem>
                  <SelectItem value="budget">
                    {t('memory.categories.budget')}
                  </SelectItem>
                  {activeUserId && (
                    <SelectItem value="episodic">
                      {t('memory.categories.episodic')}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <Input
              className="flex-1 min-w-[220px]"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleAddMemory()
                }
              }}
              placeholder={t('memory.preferencePlaceholder')}
            />
            <Button
              type="button"
              disabled={savingMem}
              onClick={handleAddMemory}
            >
              {savingMem ? t('common.saving') : t('memory.addPreference')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
