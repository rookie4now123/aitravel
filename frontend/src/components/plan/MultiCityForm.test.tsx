// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import MultiCityForm from './MultiCityForm'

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

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderForm() {
  return render(
    <MultiCityForm
      activeUserId={null}
      guestMemoryStrings={[]}
      importedSlots={null}
      onGenerated={vi.fn()}
      onResetProgress={vi.fn()}
      onProgressEvent={vi.fn()}
      onMetricsReceived={vi.fn()}
      onProgressFinished={vi.fn()}
      onProgressError={vi.fn()}
      onStatusText={vi.fn()}
    />,
  )
}

describe('MultiCityForm stop list FLIP reflow', () => {
  it('drops in added stops from + Add City Stop and FLIPs swapped or removed rows via translateY', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    const animateSpy = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    }))

    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = animateSpy

    // Assign vertical top positions based on DOM index inside the stops list wrapper
    const originalGetBCR = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement
      if (el.dataset.stopId && el.parentElement) {
        const idx = Array.from(el.parentElement.children).indexOf(el)
        const top = 120 + Math.max(0, idx) * 52
        return new DOMRect(0, top, 600, 40)
      }
      if (el.textContent.includes('+ Add City Stop')) {
        return new DOMRect(500, 60, 100, 32)
      }
      return originalGetBCR.call(this)
    }

    try {
      renderForm()

      // Add 2nd stop: should drop from addButton.bottom (92) down to row 2 top (172) => dropY = -80
      fireEvent.click(screen.getByRole('button', { name: '+ Add City Stop' }))
      expect(animateSpy).toHaveBeenCalledTimes(1)
      expect(animateSpy.mock.calls[0][0]).toEqual([
        { opacity: 0, transform: 'translate3d(0, -80px, 0) scale(0.97)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(animateSpy.mock.calls[0][1]).toEqual({
        duration: 220,
        easing: 'ease-in-out',
      })

      // Add 3rd stop: drops from 92 down to row 3 top (224) => dropY = -132
      animateSpy.mockClear()
      fireEvent.click(screen.getByRole('button', { name: '+ Add City Stop' }))
      expect(animateSpy).toHaveBeenCalledTimes(1)
      expect(animateSpy.mock.calls[0][0][0]).toEqual({
        opacity: 0,
        transform: 'translate3d(0, -132px, 0) scale(0.97)',
      })

      // Typing into a city input must NOT trigger row reflow animations
      animateSpy.mockClear()
      const firstInput = screen.getByPlaceholderText(/Stop 1 city/)
      fireEvent.change(firstInput, { target: { value: 'Tokyo' } })
      expect(animateSpy).not.toHaveBeenCalled()

      // Move Stop 1 down (swaps index 0 and 1 => +52px and -52px FLIP)
      const downButtons = screen.getAllByTitle('Move stop down')
      fireEvent.click(downButtons[0])
      expect(animateSpy).toHaveBeenCalledTimes(2)
      expect(animateSpy.mock.calls[0][0]).toEqual([
        { transform: 'translate3d(0, 52px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(animateSpy.mock.calls[1][0]).toEqual([
        { transform: 'translate3d(0, -52px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])

      // Remove first row => remaining two rows glide up by +52px
      animateSpy.mockClear()
      const removeButtons = screen.getAllByRole('button', { name: 'Remove' })
      fireEvent.click(removeButtons[0])
      expect(animateSpy).toHaveBeenCalledTimes(2)
      expect(animateSpy.mock.calls[0][0]).toEqual([
        { transform: 'translate3d(0, 52px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
    } finally {
      Element.prototype.animate = originalAnimate
      Element.prototype.getBoundingClientRect = originalGetBCR
    }
  })

  it('uses opacity-only fade on add and suppresses movement under prefers-reduced-motion', () => {
    stubMatchMedia(true)
    const animateSpy = vi.fn().mockImplementation(() => ({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    }))
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = animateSpy

    try {
      renderForm()
      fireEvent.click(screen.getByRole('button', { name: '+ Add City Stop' }))
      expect(animateSpy).toHaveBeenCalledTimes(1)
      expect(animateSpy.mock.calls[0]).toEqual([
        [{ opacity: 0.72 }, { opacity: 1 }],
        { duration: 150, easing: 'ease-out' },
      ])

      animateSpy.mockClear()
      fireEvent.click(screen.getAllByTitle('Move stop down')[0])
      expect(animateSpy).not.toHaveBeenCalled()
    } finally {
      Element.prototype.animate = originalAnimate
    }
  })
})
