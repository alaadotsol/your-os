import React, { useEffect, useRef, useState } from 'react'
import { clock, effect, frameLoop, init, surface } from 'vgpu'
import radiantGreetingShader from '../shaders/radiantGreeting.wgsl'

interface GreetingHeroProps {
  greeting: string
  firstName?: string
  dateLabel: string
  lastSyncedLabel: string
  statusLine: string
  isSyncRunning?: boolean
  onTriggerSync?: () => Promise<void>
}

type RgbaTuple = [number, number, number, number]

const WARM_CHAMPAGNE: RgbaTuple = [0.992, 0.91, 0.784, 1.0]

function parseCssColor(raw: string, fallback: RgbaTuple): RgbaTuple {
  const s = (raw || '').trim()
  if (!s) return fallback
  if (s.startsWith('#')) {
    const hex = s.slice(1)
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16) / 255
      const g = parseInt(hex[1] + hex[1], 16) / 255
      const b = parseInt(hex[2] + hex[2], 16) / 255
      if (Number.isFinite(r + g + b)) return [r, g, b, 1]
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16) / 255
      const g = parseInt(hex.slice(2, 4), 16) / 255
      const b = parseInt(hex.slice(4, 6), 16) / 255
      if (Number.isFinite(r + g + b)) return [r, g, b, 1]
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (m) {
    const r = Math.min(255, Math.max(0, Number(m[1]))) / 255
    const g = Math.min(255, Math.max(0, Number(m[2]))) / 255
    const b = Math.min(255, Math.max(0, Number(m[3]))) / 255
    if (Number.isFinite(r + g + b)) return [r, g, b, 1]
  }
  return fallback
}

function readThemePalette(): {
  bgColor: RgbaTuple
  accentColor: RgbaTuple
  isLight: number
} {
  if (typeof window === 'undefined') {
    return {
      bgColor: [0.094, 0.094, 0.11, 1],
      accentColor: [0.659, 0.333, 0.969, 1],
      isLight: 0,
    }
  }
  const styles = getComputedStyle(document.documentElement)
  const bgColor = parseCssColor(styles.getPropertyValue('--bg-card'), [0.094, 0.094, 0.11, 1])
  const accentColor = parseCssColor(styles.getPropertyValue('--accent-brand'), [0.659, 0.333, 0.969, 1])
  const lum = 0.2126 * bgColor[0] + 0.7152 * bgColor[1] + 0.0722 * bgColor[2]
  const isLight = lum > 0.5 ? 1 : 0
  return { bgColor, accentColor, isLight }
}

const GreetingHeroInner: React.FC<GreetingHeroProps> = ({
  greeting,
  firstName = 'there',
  dateLabel,
  lastSyncedLabel,
  statusLine,
  isSyncRunning = false,
  onTriggerSync,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [gpuReady, setGpuReady] = useState(false)
  const [fallbackPos, setFallbackPos] = useState<{ x: number; y: number; active: boolean }>({
    x: 78,
    y: 50,
    active: false,
  })

  // Live pointer state updated outside React render cycle for 120fps WebGPU response
  const pointerRef = useRef({
    targetX: 0.84,
    targetY: 0.5,
    currX: 0.84,
    currY: 0.5,
    velX: 0,
    velY: 0,
    hoverTarget: 0,
    hoverCurr: 0,
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof navigator === 'undefined' || !('gpu' in navigator)) return

    let disposed = false
    let stopLoop: (() => void) | null = null
    let disposeSurface: (() => void) | null = null
    let disposeGpu: (() => void) | null = null
    let unsubResize: (() => void) | null = null
    let themeObserver: MutationObserver | null = null

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const boot = async () => {
      try {
        const gpu = await init()
        if (disposed) {
          gpu.dispose()
          return
        }
        disposeGpu = () => gpu.dispose()

        const canvasSurface = surface(gpu, canvas, {
          dpr: [1, 2],
          autoResize: true,
        })
        disposeSurface = () => canvasSurface.dispose()

        let palette = readThemePalette()
        const initialAspect =
          canvasSurface.size[1] > 0 ? canvasSurface.size[0] / canvasSurface.size[1] : 5.0

        const shaderEffect = effect(gpu, radiantGreetingShader, {
          set: {
            params: {
              time: 0,
              hover: 0,
              aspect: initialAspect,
              isLight: palette.isLight,
              mouse: [pointerRef.current.currX, pointerRef.current.currY],
              velocity: [0, 0],
              bgColor: palette.bgColor,
              accentColor: palette.accentColor,
              warmColor: WARM_CHAMPAGNE,
            },
          },
        })

        unsubResize = canvasSurface.onResize((ev) => {
          const aspect = ev.height > 0 ? ev.width / ev.height : 5.0
          shaderEffect.set({ params: { aspect } })
        })

        themeObserver = new MutationObserver(() => {
          palette = readThemePalette()
          shaderEffect.set({
            params: {
              bgColor: palette.bgColor,
              accentColor: palette.accentColor,
              isLight: palette.isLight,
            },
          })
        })
        themeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['style', 'data-theme', 'class'],
        })

        const gpuClock = clock(gpu)
        setGpuReady(true)

        // Pause WebGPU draw calls when hero is scrolled out of view
        let heroVisible = true
        let visObserver: IntersectionObserver | null = null
        if (containerRef.current && 'IntersectionObserver' in window) {
          visObserver = new IntersectionObserver(
            (entries) => {
              heroVisible = entries[0]?.isIntersecting ?? true
            },
            { threshold: 0.01 }
          )
          visObserver.observe(containerRef.current)
        }

        // Reuse uniform buffers/objects across frames to avoid 120fps GC churn
        const mouseTuple: [number, number] = [pointerRef.current.currX, pointerRef.current.currY]
        const velTuple: [number, number] = [0, 0]
        const frameParams = {
          params: {
            time: 0,
            hover: 0,
            aspect: initialAspect,
            mouse: mouseTuple,
            velocity: velTuple,
          },
        }

        const handle = frameLoop(gpu, (frame) => {
          if (disposed || !heroVisible || document.visibilityState === 'hidden') return
          const dt = Math.min(0.05, Math.max(0.001, gpuClock.deltaTime || 0.016))
          const t = prefersReducedMotion ? 0 : gpuClock.time
          const ptr = pointerRef.current

          // When unhovered, smoothly glide back into the serene ambient right-side orbit
          const idleX = 0.84 + Math.sin(t * 0.35) * 0.045
          const idleY = 0.5 + Math.cos(t * 0.28) * 0.085
          const isHovering = ptr.hoverTarget > 0.5

          // Responsive magnetic follow while inside; slow liquid-silk drift back on exit
          const goalX = isHovering ? idleX + (ptr.targetX - idleX) * 0.76 : idleX
          const goalY = isHovering ? idleY + (ptr.targetY - idleY) * 0.76 : idleY

          const posRate = isHovering ? 7.5 : 1.75
          const smooth = 1 - Math.exp(-dt * posRate)
          const nextX = ptr.currX + (goalX - ptr.currX) * smooth
          const nextY = ptr.currY + (goalY - ptr.currY) * smooth

          const rawVx = isHovering ? (nextX - ptr.currX) / dt : 0
          const rawVy = isHovering ? (nextY - ptr.currY) / dt : 0
          const velSmooth = 1 - Math.exp(-dt * (isHovering ? 7.0 : 2.5))

          ptr.velX += (Math.max(-1.4, Math.min(1.4, rawVx * 0.42)) - ptr.velX) * velSmooth
          ptr.velY += (Math.max(-1.4, Math.min(1.4, rawVy * 0.42)) - ptr.velY) * velSmooth
          ptr.currX = nextX
          ptr.currY = nextY

          const hoverRate = isHovering ? 5.5 : 1.6
          ptr.hoverCurr += (ptr.hoverTarget - ptr.hoverCurr) * (1 - Math.exp(-dt * hoverRate))

          const aspect =
            canvasSurface.size[1] > 0 ? canvasSurface.size[0] / canvasSurface.size[1] : initialAspect

          mouseTuple[0] = ptr.currX
          mouseTuple[1] = ptr.currY
          velTuple[0] = ptr.velX
          velTuple[1] = ptr.velY
          frameParams.params.time = t
          frameParams.params.hover = ptr.hoverCurr
          frameParams.params.aspect = aspect

          shaderEffect.set(frameParams)
          frame.pass(canvasSurface, shaderEffect)
        })

        stopLoop = () => {
          visObserver?.disconnect()
          handle.stop()
        }
      } catch {
        // WebGPU unavailable or blocked; CSS radiant fallback remains active
        setGpuReady(false)
      }
    }

    void boot()

    return () => {
      disposed = true
      themeObserver?.disconnect()
      unsubResize?.()
      stopLoop?.()
      disposeSurface?.()
      disposeGpu?.()
    }
  }, [])

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    pointerRef.current.targetX = nx
    pointerRef.current.targetY = ny
    pointerRef.current.hoverTarget = 1
    if (!gpuReady) {
      setFallbackPos({ x: nx * 100, y: ny * 100, active: true })
    }
  }

  const handlePointerLeave = () => {
    pointerRef.current.hoverTarget = 0
    if (!gpuReady) {
      setFallbackPos({ x: 84, y: 50, active: false })
    }
  }

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerEnter={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)]/80 card-surface min-h-[7.25rem] sm:min-h-[8rem] flex items-center"
      style={{
        contain: 'layout style paint',
        ...(!gpuReady
          ? {
              backgroundImage: `radial-gradient(460px circle at ${fallbackPos.x}% ${fallbackPos.y}%, rgba(253, 232, 200, ${fallbackPos.active ? 0.16 : 0.1}), transparent 62%), radial-gradient(620px circle at 84% 50%, var(--accent-soft), transparent 70%)`,
            }
          : {}),
      }}
    >
      {/* Interactive WebGPU Radiant Canvas (powered by vgpu.sh) */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-500 ${
          gpuReady ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Crisp Minimal Foreground Content */}
      <div className="relative z-10 w-full px-5 sm:px-6 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-fg">
            <span className="font-medium text-[var(--text)]/80">{dateLabel}</span>
            {isSyncRunning && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-accent">Syncing...</span>
              </>
            )}
          </div>

          <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--text)] leading-tight">
            {greeting}, {firstName}
          </h2>

          <p className="text-xs text-muted-fg leading-snug">
            {statusLine}
          </p>
        </div>
      </div>
    </div>
  )
}

export const GreetingHero = React.memo(GreetingHeroInner)
