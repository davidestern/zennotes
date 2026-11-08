// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SMOOTH_SCROLL_DURATION_MS,
  easeQuadratic,
  scrollAt,
  smoothScrollBy
} from './personal-smooth-scroll'

let frames: Array<FrameRequestCallback | null> = []
let now = 0

beforeEach(() => {
  frames = []
  now = 1000
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    frames.push(cb)
    return frames.length
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames[id - 1] = null
  })
})
afterEach(() => vi.restoreAllMocks())

/** Run the frames queued so far, `ms` after the previous frame. */
function frame(ms = 16): void {
  now += ms
  const queued = frames
  frames = []
  for (const cb of queued) cb?.(now)
}

function scroller(scrollHeight = 2000, clientHeight = 400, scrollTop = 0): HTMLElement {
  const el = document.createElement('div')
  let top = scrollTop
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight })
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (v: number) => {
      top = v
    }
  })
  document.body.appendChild(el)
  return el
}

const microtasks = (): Promise<void> => Promise.resolve()

describe('smooth scroll', () => {
  it('eases from start to end', () => {
    expect(easeQuadratic(0)).toBe(0)
    expect(easeQuadratic(0.5)).toBe(0.5)
    expect(easeQuadratic(1)).toBe(1)
    expect(scrollAt(0, 200, 0, 150)).toBe(0)
    expect(scrollAt(0, 200, 75, 150)).toBe(100)
    expect(scrollAt(0, 200, 999, 150)).toBe(200)
  })

  it('jumps at once for a plain object, clamped', () => {
    const fake = { scrollHeight: 1000, clientHeight: 400, scrollTop: 500 }
    smoothScrollBy(fake, 200)
    expect(fake.scrollTop).toBe(600)
  })

  it('animates a real element over the duration', async () => {
    const el = scroller()
    smoothScrollBy(el, 200)
    expect(el.scrollTop).toBe(0)
    await microtasks()
    frame(0)
    expect(el.scrollTop).toBe(0)
    frame(SMOOTH_SCROLL_DURATION_MS / 2)
    expect(el.scrollTop).toBe(100)
    frame(SMOOTH_SCROLL_DURATION_MS / 2)
    expect(el.scrollTop).toBe(200)
    expect(frames).toHaveLength(0)
  })

  it('overrides a scroll-into-view jump that lands before the first frame', async () => {
    const el = scroller()
    smoothScrollBy(el, 200)
    await microtasks()
    el.scrollTop = 350 // CodeMirror revealing the cursor
    frame(0)
    expect(el.scrollTop).toBe(0)
  })

  it('stacks a second press onto the running target', async () => {
    const el = scroller()
    smoothScrollBy(el, 200)
    await microtasks()
    frame(0)
    frame(50)
    smoothScrollBy(el, 200)
    await microtasks()
    frame(0)
    frame(SMOOTH_SCROLL_DURATION_MS)
    expect(el.scrollTop).toBe(400)
  })

  it('clamps at the end of the note', async () => {
    const el = scroller(1000, 400, 500)
    smoothScrollBy(el, 400)
    await microtasks()
    frame(0)
    frame(SMOOTH_SCROLL_DURATION_MS)
    expect(el.scrollTop).toBe(600)
  })

  it('stops when the wheel takes over', async () => {
    const el = scroller()
    smoothScrollBy(el, 200)
    await microtasks()
    frame(0)
    frame(50)
    const at = el.scrollTop
    el.dispatchEvent(new Event('wheel'))
    frame(SMOOTH_SCROLL_DURATION_MS)
    expect(el.scrollTop).toBe(at)
  })
})
