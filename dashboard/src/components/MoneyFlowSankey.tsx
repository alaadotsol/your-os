import React, { useMemo, useRef, useState } from 'react'
import { DashboardData, DisplayCurrency, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui'
import { createMoneyFormatter, fmtPct, usePrivacyMode } from '../lib/format'
import { computeSankeyFlows, SankeyFlowNode } from '../lib/financialLedger'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  data: DashboardData
  filtered: TxRecord[]
  filters: GlobalFilters
  showcaseMode?: boolean
  onSelectCategory: (cat: string) => void
  onSelectTab: (tab: 'spend' | 'trips' | 'income' | 'investments' | 'transactions') => void
}

interface SankeyNode extends SankeyFlowNode {
  clickAction?: () => void
}

const MoneyFlowSankeyInner: React.FC<Props> = ({ data, filtered, filters, showcaseMode = false, onSelectCategory, onSelectTab }) => {
  const privacyMode = usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const fmt = useMemo(() => createMoneyFormatter(cur, privacyMode), [cur, privacyMode])
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const [hoveredLink, setHoveredLink] = useState<string | null>(null)
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const onSelectCategoryRef = useRef(onSelectCategory)
  const onSelectTabRef = useRef(onSelectTab)
  onSelectCategoryRef.current = onSelectCategory
  onSelectTabRef.current = onSelectTab

  const graph = useMemo(() => {
    const flow = computeSankeyFlows(filtered, filters, {
      netWorthItems: data.net_worth.items,
      persona,
      showcaseMode,
    })
    const nodes: SankeyNode[] = flow.nodes.map((node) => ({
      ...node,
      clickAction: node.action
        ? node.action.kind === 'category'
          ? () => onSelectCategoryRef.current(node.action!.kind === 'category' ? node.action!.category : '')
          : () => onSelectTabRef.current(node.action!.kind === 'tab' ? node.action!.tab : 'spend')
        : undefined,
    }))
    return {
      nodes,
      links: flow.links,
      totalBase: flow.totalBase,
    }
  }, [data.net_worth.items, filtered, filters, persona, showcaseMode])

  // Compute deterministic pixel layout for the 4-column SVG Sankey
  const layout = useMemo(() => {
    const W = 1140
    const H = 560
    const padTop = 32
    const padBottom = 26
    const nodeW = 14
    const colX = [180, 405, 645, 875]
    const usableH = H - padTop - padBottom

    const byCol: Record<number, SankeyNode[]> = { 0: [], 1: [], 2: [], 3: [] }
    graph.nodes.forEach((n) => byCol[n.col].push(n))

    // Compute common pixel-per-dollar scale so all columns fit cleanly inside usableH with airy label spacing
    const gapByCol: Record<number, number> = { 0: 18, 1: 16, 2: 26, 3: 18 }
    const minHByCol: Record<number, number> = { 0: 14, 1: 14, 2: 18, 3: 14 }
    let scale = Infinity
    for (let c = 0; c <= 3; c++) {
      const colNodes = byCol[c]
      if (!colNodes.length) continue
      const sumV = colNodes.reduce((a, n) => a + n.value, 0)
      const totalGap = Math.max(0, colNodes.length - 1) * gapByCol[c]
      const reserveMin = colNodes.length * 4
      const avail = Math.max(120, usableH - totalGap - reserveMin)
      if (sumV > 0) scale = Math.min(scale, avail / sumV)
    }
    if (!Number.isFinite(scale)) scale = 0.0001

    const nodeRects: Record<string, SankeyNode & { x: number; y: number; h: number }> = {}
    for (let c = 0; c <= 3; c++) {
      const colNodes = byCol[c]
      const minH = minHByCol[c]
      const totalH = colNodes.reduce((a, n) => a + Math.max(minH, n.value * scale), 0) + Math.max(0, colNodes.length - 1) * gapByCol[c]
      let cy = padTop + Math.max(0, (usableH - totalH) / 2)
      for (const n of colNodes) {
        const h = Math.max(minH, n.value * scale)
        nodeRects[n.id] = { ...n, x: colX[c], y: cy, h }
        cy += h + gapByCol[c]
      }
    }

    // Track cumulative link y-offsets per node
    const srcOffset: Record<string, number> = {}
    const dstOffset: Record<string, number> = {}
    Object.keys(nodeRects).forEach((id) => { srcOffset[id] = 0; dstOffset[id] = 0 })

    // Scale links proportionally to fit exact source/target heights cleanly
    const outSum: Record<string, number> = {}
    const inSum: Record<string, number> = {}
    graph.links.forEach((l) => {
      outSum[l.source] = (outSum[l.source] || 0) + l.value
      inSum[l.target] = (inSum[l.target] || 0) + l.value
    })

    const linkPaths = graph.links.map((l, idx) => {
      const s = nodeRects[l.source]
      const t = nodeRects[l.target]
      if (!s || !t) return null
      const sh = (l.value / (outSum[l.source] || 1)) * s.h
      const th = (l.value / (inSum[l.target] || 1)) * t.h
      const sy0 = s.y + srcOffset[l.source]
      const sy1 = sy0 + sh
      const ty0 = t.y + dstOffset[l.target]
      const ty1 = ty0 + th
      srcOffset[l.source] += sh
      dstOffset[l.target] += th

      const x0 = s.x + nodeW
      const x1 = t.x
      const mx = (x0 + x1) / 2
      const d = `M ${x0} ${sy0} C ${mx} ${sy0}, ${mx} ${ty0}, ${x1} ${ty0} L ${x1} ${ty1} C ${mx} ${ty1}, ${mx} ${sy1}, ${x0} ${sy1} Z`

      return {
        key: `${l.source}-${l.target}-${idx}`,
        source: l.source,
        target: l.target,
        sourceLabel: s.label,
        targetLabel: t.label,
        value: l.value,
        pct: (l.value / graph.totalBase) * 100,
        color: l.color,
        d,
      }
    }).filter((x): x is NonNullable<typeof x> => x !== null)

    return { W, H, nodeW, colX, nodeRects: Object.values(nodeRects), linkPaths }
  }, [graph])

  const activeLinkObj = layout.linkPaths.find((l) => l.key === hoveredLink)
  const activeNodeObj = layout.nodeRects.find((n) => n.id === hoveredNode)

  const colHeaders = ['Sources', 'Inflows', 'Allocation', 'Destinations']

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="min-w-0">
          <CardTitle>Money Flow Breakdown</CardTitle>
          <CardDescription>Inflows to allocation and spend</CardDescription>
        </div>
        <span className="text-xs font-mono-num text-muted-fg shrink-0">100% = {fmt.money(graph.totalBase)}</span>
      </CardHeader>
      <CardContent>
        {/* Fixed-height hover readout strip so hovering NEVER shifts SVG layout */}
        <div className="h-8 border-b border-subtle pb-2.5 mb-3 flex items-center justify-between gap-3 text-xs overflow-hidden">
          {activeLinkObj ? (
            <>
              <span className="truncate font-medium flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: activeLinkObj.color }} />
                <span className="truncate">
                  {activeLinkObj.sourceLabel} <span className="text-muted-fg mx-1">→</span> {activeLinkObj.targetLabel}
                </span>
              </span>
              <span className="font-mono-num font-bold text-positive shrink-0">
                {fmt.money(activeLinkObj.value)} ({fmtPct(activeLinkObj.pct)})
              </span>
            </>
          ) : activeNodeObj ? (
            <>
              <span className="truncate font-medium flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: activeNodeObj.color }} />
                <span className="truncate">{activeNodeObj.label}</span>
              </span>
              <span className="font-mono-num font-bold text-[var(--text)] shrink-0">
                {fmt.money(activeNodeObj.value)} ({fmtPct((activeNodeObj.value / graph.totalBase) * 100)})
              </span>
            </>
          ) : (
            <>
              <span className="truncate font-medium text-muted-fg">Total Inflows</span>
              <span className="font-mono-num font-semibold text-[var(--text)] shrink-0">
                {fmt.money(graph.totalBase)} (100%)
              </span>
            </>
          )}
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${layout.W} ${layout.H}`}
            className="w-full min-w-[51.25rem] h-auto select-none block"
          >
            {/* Column Headers */}
            {colHeaders.map((h, i) => (
              <text
                key={h}
                x={layout.colX[i] + layout.nodeW / 2}
                y={14}
                textAnchor="middle"
                className="fill-[var(--text-muted)] text-[0.6875rem] font-medium pointer-events-none"
              >
                {h}
              </text>
            ))}

            {/* Flow Ribbons */}
            {layout.linkPaths.map((l) => {
              const isHighlighted =
                hoveredLink === l.key ||
                hoveredNode === l.source ||
                hoveredNode === l.target
              const dimmed = (hoveredLink || hoveredNode) && !isHighlighted
              return (
                <path
                  key={l.key}
                  d={l.d}
                  fill={l.color}
                  fillOpacity={isHighlighted ? 0.62 : dimmed ? 0.08 : 0.28}
                  stroke={l.color}
                  strokeOpacity={isHighlighted ? 0.9 : 0.15}
                  strokeWidth={0.75}
                  className="transition-opacity duration-150 cursor-pointer"
                  onMouseEnter={() => setHoveredLink(l.key)}
                  onMouseLeave={() => setHoveredLink(null)}
                />
              )
            })}

            {/* Nodes + Crisp Labels */}
            {layout.nodeRects.map((n) => {
              const pct = (n.value / graph.totalBase) * 100
              const isLeft = n.col === 0
              const isMidHub = n.col === 1
              const labelX = isLeft ? n.x - 8 : n.x + layout.nodeW + 8
              const anchor = isLeft ? 'end' : 'start'
              const midY = n.y + n.h / 2
              const active = hoveredNode === n.id
              return (
                <g key={n.id}>
                  <rect
                    x={n.x}
                    y={n.y}
                    width={layout.nodeW}
                    height={n.h}
                    rx={3}
                    fill={n.color}
                    opacity={active ? 1 : 0.92}
                    className={n.clickAction ? 'cursor-pointer' : ''}
                    onMouseEnter={() => setHoveredNode(n.id)}
                    onMouseLeave={() => setHoveredNode(null)}
                    onClick={() => n.clickAction?.()}
                  />
                  {isMidHub ? (
                    <g className="pointer-events-none">
                      <text
                        x={n.x + layout.nodeW / 2}
                        y={n.y - 6}
                        textAnchor="middle"
                        className="fill-current text-[0.6875rem] font-bold"
                      >
                        {n.label}
                      </text>
                      <text
                        x={n.x + layout.nodeW / 2}
                        y={n.y + n.h + 13}
                        textAnchor="middle"
                        className="fill-[var(--positive)] text-[0.6875rem] font-mono-num font-bold"
                      >
                        {fmt.compact(n.value)} (100%)
                      </text>
                    </g>
                  ) : (
                    <g className="pointer-events-none">
                      <text
                        x={labelX}
                        y={midY - 2}
                        textAnchor={anchor}
                        className="fill-current text-[0.6875rem] font-semibold"
                      >
                        {n.label}
                      </text>
                      <text
                        x={labelX}
                        y={midY + 11}
                        textAnchor={anchor}
                        className="fill-[var(--text-muted)] text-[0.625rem] font-mono-num"
                      >
                        {fmt.compact(n.value)} • {fmtPct(pct)}
                      </text>
                    </g>
                  )}
                </g>
              )
            })}
          </svg>
        </div>
      </CardContent>
    </Card>
  )
}

export const MoneyFlowSankey = React.memo(MoneyFlowSankeyInner)
