// Personal smooth scrolling for Vim <C-d> / <C-u> (fork-only, not upstream).
//
// Mirrors ~/.config/nvim/lua/plugins/neoscroll.lua: 150 ms, quadratic easing.
//
// The half-page motion moves the cursor at once and used to jump scrollTop in
// the same tick. Animating instead has one catch: when the motion's Vim
// operation ends, codemirror-vim dispatches `scrollIntoView`, and if the new
// cursor is below the fold CodeMirror jumps the scroller in its next measure
// frame. The first animation frame is therefore requested from a microtask,
// i.e. after that dispatch has queued CodeMirror's measure, so within the
// same frame our write lands after CodeMirror's and before paint.

export const SMOOTH_SCROLL_DURATION_MS = 150

type Animation = {
  from: number
  to: number
  start: number
  frame: number | null
}

const running = new WeakMap<HTMLElement, Animation>()

/** Quadratic ease-in-out, like neoscroll's "quadratic". */
export function easeQuadratic(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

/** Scroll position at `elapsed` ms of an animation from `from` to `to`. */
export function scrollAt(from: number, to: number, elapsed: number, duration: number): number {
  if (duration <= 0 || elapsed >= duration) return to
  return from + (to - from) * easeQuadratic(Math.max(0, elapsed) / duration)
}

function isAnimatable(el: unknown): el is HTMLElement {
  if (typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) return false
  const win = el.ownerDocument?.defaultView
  if (!win || typeof win.requestAnimationFrame !== 'function') return false
  return !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * Scroll `scroller` vertically by `delta` px, clamped to its range. Animated
 * for a real element; plain objects (unit-test fakes) and reduced-motion
 * users get the instant jump. Presses during an animation stack: the next
 * delta is measured from where the running animation is heading.
 */
export function smoothScrollBy(
  scroller: { clientHeight: number; scrollHeight: number; scrollTop: number },
  delta: number
): void {
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
  const clamp = (top: number): number => Math.max(0, Math.min(maxTop, top))

  if (!isAnimatable(scroller)) {
    scroller.scrollTop = clamp(scroller.scrollTop + delta)
    return
  }

  const el = scroller
  const win = el.ownerDocument.defaultView!
  const previous = running.get(el)
  if (previous?.frame != null) win.cancelAnimationFrame(previous.frame)
  const from = el.scrollTop
  const to = clamp((previous ? previous.to : from) + delta)
  if (to === from && !previous) return

  const anim: Animation = { from, to, start: 0, frame: null }
  running.set(el, anim)

  const step = (now: number): void => {
    if (running.get(el) !== anim) return
    if (!anim.start) anim.start = now
    const elapsed = now - anim.start
    el.scrollTop = scrollAt(anim.from, anim.to, elapsed, SMOOTH_SCROLL_DURATION_MS)
    if (elapsed >= SMOOTH_SCROLL_DURATION_MS) {
      running.delete(el)
      return
    }
    anim.frame = win.requestAnimationFrame(step)
  }

  // Hold the start position for this tick (CodeMirror reads scrollTop when it
  // measures), then animate from the frame after its scrollIntoView.
  queueMicrotask(() => {
    if (running.get(el) !== anim) return
    anim.frame = win.requestAnimationFrame(step)
  })

  // A wheel or trackpad scroll takes over: stop animating.
  if (!wheelWatched.has(el)) {
    wheelWatched.add(el)
    el.addEventListener('wheel', () => cancelSmoothScroll(el), { passive: true })
  }
}

const wheelWatched = new WeakSet<HTMLElement>()

/** Stop any running animation on `el`, leaving it where it is. */
export function cancelSmoothScroll(el: HTMLElement): void {
  const anim = running.get(el)
  if (!anim) return
  if (anim.frame != null) el.ownerDocument.defaultView?.cancelAnimationFrame(anim.frame)
  running.delete(el)
}
