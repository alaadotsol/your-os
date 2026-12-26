import React, { Children, isValidElement, useLayoutEffect, useRef } from 'react'

const FLIP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const SLIDE_MS = 240
const EXIT_MS = 160
const ENTER_MS = 190
const SWAP_MS = 130

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )
}

interface ActiveSkirt {
  skirtEl: HTMLDivElement
  capEl: HTMLDivElement
  capBorderEl: HTMLDivElement
  startDeltaH: number
  prevOverflow: string
  prevBorderBottom: string
  prevRadiusBL: string
  prevRadiusBR: string
  prevPosition: string
  skirtAnim: Animation
  capAnim: Animation
  capBorderAnim: Animation
  cleanup: () => void
}

interface ActiveSlide {
  anim: Animation
  startY: number
}

const activeCardSkirts = new WeakMap<HTMLElement, ActiveSkirt>()
const activeSlideAnims = new WeakMap<HTMLElement, ActiveSlide>()

function getVisualTranslateY(el: HTMLElement): number {
  const rec = activeSlideAnims.get(el)
  if (!rec || rec.anim.playState !== 'running') return 0
  const progress = rec.anim.effect?.getComputedTiming().progress
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return 0
  return rec.startY * (1 - progress)
}

function runGpuSlideY(el: HTMLElement, deltaY: number, duration = SLIDE_MS): void {
  if (Math.abs(deltaY) < 0.5) return
  const existing = activeSlideAnims.get(el)
  let totalY = deltaY
  if (existing && existing.anim.playState === 'running') {
    totalY += getVisualTranslateY(el)
    existing.anim.cancel()
  }
  if (Math.abs(totalY) < 0.5) return
  const anim = el.animate(
    [
      { transform: `translate3d(0, ${totalY}px, 0)` },
      { transform: 'translate3d(0, 0, 0)' },
    ],
    {
      duration,
      easing: FLIP_EASING,
    }
  )
  const record: ActiveSlide = { anim, startY: totalY }
  activeSlideAnims.set(el, record)
  const finish = () => {
    if (activeSlideAnims.get(el) === record) {
      activeSlideAnims.delete(el)
    }
  }
  anim.onfinish = finish
  anim.oncancel = finish
}

function animateCardBottomSkirt(card: HTMLElement, rawDeltaH: number): void {
  if (rawDeltaH <= 1) return

  let deltaH = rawDeltaH
  const existing = activeCardSkirts.get(card)
  if (existing) {
    // Accumulate remaining visual offset if a second clear hits mid-glide (zero reflow)
    const progress = existing.capAnim.effect?.getComputedTiming().progress
    const remainingRatio = typeof progress === 'number' && Number.isFinite(progress) ? Math.max(0, 1 - progress) : 0
    deltaH = rawDeltaH + existing.startDeltaH * remainingRatio
    existing.cleanup()
  }

  // Use CSS custom properties directly (zero getComputedStyle forced reflow)
  const radiusPx = 16
  const borderRadius = '1rem'
  const bg = 'var(--bg-card)'
  const borderColor = 'var(--border)'

  const prevOverflow = card.style.overflow
  const prevBorderBottom = card.style.borderBottomColor
  const prevRadiusBL = card.style.borderBottomLeftRadius
  const prevRadiusBR = card.style.borderBottomRightRadius
  const prevPosition = card.style.position

  card.style.overflow = 'visible'
  card.style.borderBottomColor = 'transparent'
  card.style.borderBottomLeftRadius = '0px'
  card.style.borderBottomRightRadius = '0px'

  // Middle vertical extension strip: spans [H_new - R, H_new - R + u * deltaH] via scaleY(1 -> 0) on GPU
  const skirtEl = document.createElement('div')
  skirtEl.setAttribute('data-flip-ghost', '1')
  skirtEl.setAttribute('aria-hidden', 'true')
  skirtEl.style.cssText = [
    'position:absolute',
    'left:-1px',
    'right:-1px',
    `top:calc(100% - ${radiusPx}px)`,
    `height:${deltaH}px`,
    `background:${bg}`,
    `border-left:1px solid ${borderColor}`,
    `border-right:1px solid ${borderColor}`,
    'pointer-events:none',
    'z-index:0',
    'transform-origin:top center',
    'will-change:transform',
    'contain:layout style paint',
  ].join(';')

  // Bottom rounded fill cap (z:0 behind ghosts/rows)
  const capEl = document.createElement('div')
  capEl.setAttribute('data-flip-ghost', '1')
  capEl.setAttribute('aria-hidden', 'true')
  capEl.style.cssText = [
    'position:absolute',
    'left:-1px',
    'right:-1px',
    'bottom:-1px',
    `height:${radiusPx}px`,
    `background:${bg}`,
    `border-radius:0 0 ${borderRadius} ${borderRadius}`,
    'pointer-events:none',
    'z-index:0',
    'will-change:transform',
    'contain:layout style paint',
  ].join(';')

  // Bottom rounded border stroke cap (z:3 above rows so corners stay razor sharp)
  const capBorderEl = document.createElement('div')
  capBorderEl.setAttribute('data-flip-ghost', '1')
  capBorderEl.setAttribute('aria-hidden', 'true')
  capBorderEl.style.cssText = [
    'position:absolute',
    'left:-1px',
    'right:-1px',
    'bottom:-1px',
    `height:${radiusPx}px`,
    'background:transparent',
    `border-left:1px solid ${borderColor}`,
    `border-right:1px solid ${borderColor}`,
    `border-bottom:1px solid ${borderColor}`,
    `border-radius:0 0 ${borderRadius} ${borderRadius}`,
    'pointer-events:none',
    'z-index:3',
    'will-change:transform',
    'contain:layout style paint',
  ].join(';')

  card.appendChild(skirtEl)
  card.appendChild(capEl)
  card.appendChild(capBorderEl)

  const skirtAnim = skirtEl.animate(
    [
      { transform: 'scaleY(1)' },
      { transform: 'scaleY(0)' },
    ],
    { duration: SLIDE_MS, easing: FLIP_EASING, fill: 'forwards' }
  )

  const capKeyframes = [
    { transform: `translate3d(0, ${deltaH}px, 0)` },
    { transform: 'translate3d(0, 0, 0)' },
  ]
  const capTiming: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: FLIP_EASING, fill: 'forwards' }
  const capAnim = capEl.animate(capKeyframes, capTiming)
  const capBorderAnim = capBorderEl.animate(capKeyframes, capTiming)

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    skirtAnim.cancel()
    capAnim.cancel()
    capBorderAnim.cancel()
    skirtEl.remove()
    capEl.remove()
    capBorderEl.remove()
    card.style.overflow = prevOverflow
    card.style.borderBottomColor = prevBorderBottom
    card.style.borderBottomLeftRadius = prevRadiusBL
    card.style.borderBottomRightRadius = prevRadiusBR
    card.style.position = prevPosition
    if (activeCardSkirts.get(card)?.cleanup === cleanup) {
      activeCardSkirts.delete(card)
    }
  }

  activeCardSkirts.set(card, {
    skirtEl,
    capEl,
    capBorderEl,
    startDeltaH: deltaH,
    prevOverflow,
    prevBorderBottom,
    prevRadiusBL,
    prevRadiusBR,
    prevPosition,
    skirtAnim,
    capAnim,
    capBorderAnim,
    cleanup,
  })

  capAnim.onfinish = cleanup
}

function animateFollowingSiblings(listEl: HTMLElement, deltaH: number): void {
  if (Math.abs(deltaH) < 0.5) return

  // 1. Slide any direct sibling elements below the list inside the same card (e.g. card footer bar)
  let sib = listEl.nextElementSibling as HTMLElement | null
  while (sib) {
    if (!sib.hasAttribute('data-flip-ghost')) {
      runGpuSlideY(sib, deltaH)
    }
    sib = sib.nextElementSibling as HTMLElement | null
  }

  // 2. Slide the card's GPU bottom skirt (if shrinking) and any cards below this card inside a [data-smooth-stack]
  const card = listEl.closest<HTMLElement>('[data-smooth-card="1"]')
  if (!card) return

  if (deltaH > 1) {
    animateCardBottomSkirt(card, deltaH)
  }

  const stack = card.parentElement?.closest<HTMLElement>('[data-smooth-stack="1"]')
  if (stack) {
    // Find direct child of stack that contains this card
    let stackItem: HTMLElement | null = card
    while (stackItem && stackItem.parentElement !== stack) {
      stackItem = stackItem.parentElement
    }
    if (stackItem) {
      let nextStackItem = stackItem.nextElementSibling as HTMLElement | null
      while (nextStackItem) {
        if (!nextStackItem.hasAttribute('data-flip-ghost')) {
          runGpuSlideY(nextStackItem, deltaH)
        }
        nextStackItem = nextStackItem.nextElementSibling as HTMLElement | null
      }
    }
  }
}

interface RowSnapshot {
  top: number
  height: number
  node: HTMLElement
}

interface SmoothListProps {
  children: React.ReactNode
  /** Change this key when switching tabs/filters so the whole list crossfades cleanly instead of FLIP-sliding. */
  listKey?: string | number
  /** Render crisp 1px dividers between rows (never flashes on exit). */
  divided?: boolean
  className?: string
  emptyState?: React.ReactNode
}

/**
 * 100% GPU-composited FLIP list container.
 * - Zero per-frame layout recalculations or paints (all motion runs on Web Animations API compositor thread).
 * - Rapid-fire click safe (accumulates mid-flight translateY offsets cleanly).
 * - Automatically glides card footers, card bottom border skirts, and following cards in a [data-smooth-stack].
 */
export const SmoothList: React.FC<SmoothListProps> = ({
  children,
  listKey = 'default',
  divided = true,
  className = '',
  emptyState,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const ghostLayerRef = useRef<HTMLDivElement>(null)
  const rowsGroupRef = useRef<HTMLDivElement>(null)
  const rowNodesRef = useRef<Map<string, HTMLElement>>(new Map())
  const prevSnapshotsRef = useRef<Map<string, RowSnapshot>>(new Map())
  const prevHeightRef = useRef<number>(0)
  const prevListKeyRef = useRef<string | number>(listKey)
  const didMountRef = useRef<boolean>(false)

  const items = Children.toArray(children).filter(isValidElement)
  const isEmpty = items.length === 0

  useLayoutEffect(() => {
    const container = containerRef.current
    const ghostLayer = ghostLayerRef.current
    if (!container || !ghostLayer) return

    const reduced = prefersReducedMotion()
    const currentNodes = rowNodesRef.current
    const prevSnapshots = prevSnapshotsRef.current
    const prevHeight = prevHeightRef.current
    const newHeight = container.offsetHeight
    const listKeyChanged = prevListKeyRef.current !== listKey

    // Snapshot next state for the following render
    const nextSnapshots = new Map<string, RowSnapshot>()
    currentNodes.forEach((node, key) => {
      if (node.isConnected) {
        nextSnapshots.set(key, {
          top: node.offsetTop,
          height: node.offsetHeight,
          node,
        })
      }
    })

    if (!didMountRef.current || reduced) {
      didMountRef.current = true
      prevSnapshotsRef.current = nextSnapshots
      prevHeightRef.current = newHeight
      prevListKeyRef.current = listKey
      return
    }

    if (listKeyChanged) {
      // Clear any leftover ghosts from previous tab and run crisp GPU opacity swap
      ghostLayer.replaceChildren()
      container.animate(
        [{ opacity: 0.45 }, { opacity: 1 }],
        { duration: SWAP_MS, easing: FLIP_EASING }
      )
      prevSnapshotsRef.current = nextSnapshots
      prevHeightRef.current = newHeight
      prevListKeyRef.current = listKey
      return
    }

    const removedKeys: string[] = []
    prevSnapshots.forEach((_, key) => {
      if (!nextSnapshots.has(key)) removedKeys.push(key)
    })

    const addedKeys: string[] = []
    nextSnapshots.forEach((_, key) => {
      if (!prevSnapshots.has(key)) addedKeys.push(key)
    })

    // 1. Spawn GPU-only detached ghosts for removed rows (0 layout, 0 React re-render)
    if (removedKeys.length > 0) {
      for (const key of removedKeys) {
        const snap = prevSnapshots.get(key)
        if (!snap) continue
        const ghost = snap.node.cloneNode(true) as HTMLElement
        ghost.removeAttribute('id')
        ghost.setAttribute('data-flip-ghost', '1')
        ghost.setAttribute('aria-hidden', 'true')
        // Strip interactive focusability from ghost
        ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
        const groupOffset = rowsGroupRef.current ? getVisualTranslateY(rowsGroupRef.current) : 0
        const currentVisualOffset = getVisualTranslateY(snap.node) + groupOffset
        ghost.style.position = 'absolute'
        ghost.style.top = `${snap.top + currentVisualOffset}px`
        ghost.style.left = '0'
        ghost.style.right = '0'
        ghost.style.width = '100%'
        ghost.style.margin = '0'
        ghost.style.pointerEvents = 'none'
        ghost.style.zIndex = '1'
        ghost.style.contain = 'layout style paint'
        ghost.style.willChange = 'transform, opacity'
        ghostLayer.appendChild(ghost)

        const exitAnim = ghost.animate(
          [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            { opacity: 0, transform: 'translate3d(0, -5px, 0) scale(0.985)' },
          ],
          { duration: EXIT_MS, easing: FLIP_EASING, fill: 'forwards' }
        )
        const removeGhost = () => ghost.remove()
        exitAnim.onfinish = removeGhost
        exitAnim.oncancel = removeGhost
      }
    }

    // 2. FLIP-glide surviving rows purely on GPU compositor
    // Fast path: when all surviving rows share the exact same deltaY (e.g. clearing the top item),
    // promote ONE single group layer instead of N individual row layers.
    const movedRows: Array<{ node: HTMLElement; deltaY: number }> = []
    const enteredNodes: HTMLElement[] = []
    nextSnapshots.forEach((nextSnap, key) => {
      const prevSnap = prevSnapshots.get(key)
      if (prevSnap) {
        const deltaY = prevSnap.top - nextSnap.top
        if (Math.abs(deltaY) >= 0.5) {
          movedRows.push({ node: nextSnap.node, deltaY })
        }
      } else if (addedKeys.length > 0) {
        enteredNodes.push(nextSnap.node)
      }
    })

    const rowsGroup = rowsGroupRef.current
    const canUseSingleGroupLayer =
      Boolean(rowsGroup) &&
      movedRows.length > 1 &&
      movedRows.length === nextSnapshots.size &&
      enteredNodes.length === 0 &&
      movedRows.every((r) => Math.abs(r.deltaY - movedRows[0].deltaY) < 0.5)

    if (canUseSingleGroupLayer && rowsGroup) {
      runGpuSlideY(rowsGroup, movedRows[0].deltaY, SLIDE_MS)
    } else {
      for (const { node, deltaY } of movedRows) {
        runGpuSlideY(node, deltaY, SLIDE_MS)
      }
      for (const node of enteredNodes) {
        node.animate(
          [
            { opacity: 0, transform: 'translate3d(0, -6px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: ENTER_MS, easing: FLIP_EASING }
        )
      }
    }

    // 3. Glide card footer, card bottom border skirt, and stacked cards below together on GPU
    const deltaH = prevHeight - newHeight
    if (Math.abs(deltaH) >= 1 && (removedKeys.length > 0 || addedKeys.length > 0)) {
      animateFollowingSiblings(container, deltaH)
    }

    prevSnapshotsRef.current = nextSnapshots
    prevHeightRef.current = newHeight
    prevListKeyRef.current = listKey
  })

  // Keep a clean key map synchronized during render
  const renderedKeys = new Set<string>()

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div
        ref={ghostLayerRef}
        data-flip-ghost="1"
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-[1]"
      />
      <div ref={rowsGroupRef} className="relative z-[2]">
      {isEmpty ? (
        <div
          key="__empty__"
          ref={(el) => {
            if (el) {
              rowNodesRef.current.set('__empty__', el)
              renderedKeys.add('__empty__')
            } else {
              rowNodesRef.current.delete('__empty__')
            }
          }}
        >
          {emptyState || null}
        </div>
      ) : (
        items.map((child, idx) => {
          const itemKey = child.key != null ? String(child.key) : String(idx)
          renderedKeys.add(itemKey)
          return (
            <div
              key={itemKey}
              ref={(el) => {
                if (el) {
                  rowNodesRef.current.set(itemKey, el)
                } else {
                  rowNodesRef.current.delete(itemKey)
                }
              }}
              className={`bg-[var(--bg-card)] last:rounded-b-2xl ${
                divided ? 'border-b border-[var(--border)] last:border-b-0' : ''
              }`}
              style={{ contain: 'layout style' }}
            >
              {child}
            </div>
          )
        })
      )}
      </div>
    </div>
  )
}
