// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import * as api from '../../services/api'
import type { GuestMemoryItem } from '../../types'
import { REDUCED_MOTION_FADE_MS } from '../../utils/motion'
import AccountMemoryPanel from './AccountMemoryPanel'

function stubMatchMedia(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reduced : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

function installMemoryRectMock() {
  const originalGetBCR = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    const el = this as HTMLElement
    if (el.dataset.memoryId && el.parentElement) {
      const idx = Array.from(el.parentElement.children).indexOf(el)
      const top = 140 + Math.max(0, idx) * 56
      return new DOMRect(0, top, 520, 44)
    }
    return originalGetBCR.call(this)
  }
  return () => {
    Element.prototype.getBoundingClientRect = originalGetBCR
  }
}

function GuestHarness({ initial }: { initial: GuestMemoryItem[] }) {
  const [items, setItems] = useState<GuestMemoryItem[]>(initial)
  return (
    <AccountMemoryPanel
      active
      activeUserId={null}
      guestMemories={items}
      onSwitchAccount={vi.fn()}
      onUpdateGuestMemories={setItems}
      onMemberMemoryCountChange={vi.fn()}
    />
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AccountMemoryPanel preference list drop-in & FLIP reflow', () => {
  it('drops added guest preferences into place and FLIPs existing rows via translateY', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installMemoryRectMock()

    try {
      render(
        <GuestHarness
          initial={[
            { id: 'g1', category: 'dietary', content: 'Vegetarian' },
            { id: 'g2', category: 'style', content: 'Boutique hotels' },
          ]}
        />,
      )

      // Initial render must not animate existing preferences
      expect(animateCalls).toHaveLength(0)

      // Typing into the input must not trigger reflow animations
      const input = screen.getByPlaceholderText(/Vegetarian, boutique hotels/i)
      fireEvent.change(input, { target: { value: 'Window seat' } })
      expect(animateCalls).toHaveLength(0)

      // Adding a new preference prepends it at index 0 and shifts g1 & g2 down by 56px
      fireEvent.click(screen.getByRole('button', { name: '+ Add Preference' }))

      expect(animateCalls).toHaveLength(3)
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: 200,
        easing: 'ease-in-out',
      })

      const g1Flip = animateCalls.find(
        (c) => c.target.dataset.memoryId === 'g1',
      )
      const g2Flip = animateCalls.find(
        (c) => c.target.dataset.memoryId === 'g2',
      )
      expect(g1Flip?.keyframes).toEqual([
        { transform: 'translate3d(0, -56px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(g2Flip?.keyframes).toEqual([
        { transform: 'translate3d(0, -56px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])

      // Deleting the newly added top row glides g1 & g2 back up (+56px)
      animateCalls.length = 0
      const deleteButtons = screen.getAllByRole('button', { name: '✕' })
      fireEvent.click(deleteButtons[0])

      expect(animateCalls).toHaveLength(2)
      expect(animateCalls[0].keyframes).toEqual([
        { transform: 'translate3d(0, 56px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: 200,
        easing: 'ease-in-out',
      })
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })

  it('keeps member rows mounted across add/delete so memory_id items drop in and FLIP at 280ms on mobile', async () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })

    vi.spyOn(api, 'listUserMemories')
      .mockResolvedValueOnce({
        user_id: 'alex',
        total: 1,
        items: [
          {
            memory_id: 'mem-1',
            user_id: 'alex',
            category: 'dietary',
            content: 'No shellfish',
          },
        ],
      })
      .mockResolvedValueOnce({
        user_id: 'alex',
        total: 2,
        items: [
          {
            memory_id: 'mem-2',
            user_id: 'alex',
            category: 'preference',
            content: 'Quiet rooms',
          },
          {
            memory_id: 'mem-1',
            user_id: 'alex',
            category: 'dietary',
            content: 'No shellfish',
          },
        ],
      })
    vi.spyOn(api, 'addUserMemory').mockResolvedValue({
      memory_id: 'mem-2',
      user_id: 'alex',
      category: 'preference',
      content: 'Quiet rooms',
    })
    vi.spyOn(api, 'deleteUserMemory').mockResolvedValue()

    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installMemoryRectMock()

    try {
      render(
        <AccountMemoryPanel
          active
          activeUserId="alex"
          guestMemories={[]}
          onSwitchAccount={vi.fn()}
          onUpdateGuestMemories={vi.fn()}
          onMemberMemoryCountChange={vi.fn()}
        />,
      )

      await waitFor(() => {
        expect(screen.getByText('No shellfish')).toBeTruthy()
      })
      // Initial fetch from DB settles without dropping in
      expect(animateCalls).toHaveLength(0)

      const input = screen.getByPlaceholderText(/Vegetarian, boutique hotels/i)
      fireEvent.change(input, { target: { value: 'Quiet rooms' } })
      fireEvent.click(screen.getByRole('button', { name: '+ Add Preference' }))

      await waitFor(() => {
        expect(screen.getByText('Quiet rooms')).toBeTruthy()
      })

      const mem2Enter = animateCalls.find(
        (c) => c.target.dataset.memoryId === 'mem-2',
      )
      const mem1Flip = animateCalls.find(
        (c) => c.target.dataset.memoryId === 'mem-1',
      )
      expect(mem2Enter?.keyframes).toEqual([
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(mem2Enter?.options).toEqual({
        duration: 280,
        easing: 'ease-in-out',
      })
      expect(mem1Flip?.keyframes).toEqual([
        { transform: 'translate3d(0, -56px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])

      // Delete top member item => mem-1 glides up
      animateCalls.length = 0
      fireEvent.click(screen.getAllByRole('button', { name: '✕' })[0])
      await waitFor(() => {
        expect(screen.queryByText('Quiet rooms')).toBeNull()
      })

      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.memoryId).toBe('mem-1')
      expect(animateCalls[0].keyframes).toEqual([
        { transform: 'translate3d(0, 56px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })

  it('uses 150ms opacity fade on add and suppresses movement under prefers-reduced-motion', () => {
    stubMatchMedia(true)
    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installMemoryRectMock()

    try {
      render(
        <GuestHarness
          initial={[{ id: 'g1', category: 'dietary', content: 'Vegetarian' }]}
        />,
      )

      const input = screen.getByPlaceholderText(/Vegetarian, boutique hotels/i)
      fireEvent.change(input, { target: { value: 'Window seat' } })
      fireEvent.click(screen.getByRole('button', { name: '+ Add Preference' }))

      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0.72 },
        { opacity: 1 },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: REDUCED_MOTION_FADE_MS,
        easing: 'ease-out',
      })

      animateCalls.length = 0
      fireEvent.click(screen.getAllByRole('button', { name: '✕' })[0])
      expect(animateCalls).toHaveLength(0)
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })
})
