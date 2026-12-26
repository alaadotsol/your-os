import React, { useEffect, useMemo, useState } from 'react'
import { evaluate } from '@mdx-js/mdx'
import * as runtime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import { Loader2 } from 'lucide-react'
import { redactMoneyText, usePrivacyMode } from '../lib/format'
import {
  createMdxComponents,
  KNOWN_MDX_COMPONENT_NAMES,
  slugifyHeading,
  type MdxTocItem,
} from './MdxResearchComponents'

const ALLOWED_HTML_TAGS = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'kbd',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
])

const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'style',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'svg',
])

const SAFE_IDENTIFIERS = new Set(['undefined', 'NaN', 'Infinity'])

function isSafeEstreeNode(node: any): boolean {
  if (!node || typeof node !== 'object') return false
  switch (node.type) {
    case 'Program':
      return Array.isArray(node.body) && node.body.every(isSafeEstreeNode)
    case 'ExpressionStatement':
      return isSafeEstreeNode(node.expression)
    case 'Literal':
      return true
    case 'Identifier':
      return SAFE_IDENTIFIERS.has(String(node.name))
    case 'UnaryExpression':
      return ['-', '+', '!'].includes(node.operator) && isSafeEstreeNode(node.argument)
    case 'ArrayExpression':
      return (
        Array.isArray(node.elements) &&
        node.elements.every((el: any) => el === null || isSafeEstreeNode(el))
      )
    case 'ObjectExpression':
      return Array.isArray(node.properties) && node.properties.every(isSafeEstreeNode)
    case 'Property': {
      if (node.computed || node.method || node.kind !== 'init') return false
      const keyOk =
        node.key?.type === 'Identifier' ||
        (node.key?.type === 'Literal' && (typeof node.key.value === 'string' || typeof node.key.value === 'number'))
      return keyOk && isSafeEstreeNode(node.value)
    }
    case 'TemplateLiteral':
      return Array.isArray(node.expressions) && node.expressions.every(isSafeEstreeNode)
    default:
      return false
  }
}

/**
 * Remark plugin that keeps MDX evaluation strictly data-only:
 * - Strips import/export ESM blocks
 * - Strips dangerous HTML tags and event-handler / dangerouslySetInnerHTML props
 * - Allows only pure JSON-like literal expressions in JSX attributes (arrays, objects, numbers, booleans, strings)
 */
function remarkSafeMdx() {
  const sanitizeNode = (node: any): any | null => {
    if (!node || typeof node !== 'object') return node

    // Disallow ESM imports / exports in user/AI research documents
    if (node.type === 'mdxjsEsm') return null

    // Convert arbitrary inline/flow JS expressions to literal text unless pure scalar literal
    if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
      const estree = node.data?.estree
      if (!estree || !isSafeEstreeNode(estree)) {
        return { type: 'text', value: `{${String(node.value || '')}}` }
      }
      return node
    }

    if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      const name = String(node.name || '')
      const lower = name.toLowerCase()
      if (!name || BLOCKED_TAGS.has(lower)) return null

      const isKnownComponent = KNOWN_MDX_COMPONENT_NAMES.has(name)
      const isAllowedHtml = ALLOWED_HTML_TAGS.has(lower)
      if (!isKnownComponent && !isAllowedHtml) {
        // Unwrap unknown tags safely so prose inside is never lost
        if (Array.isArray(node.children) && node.children.length > 0) {
          return {
            type: node.type === 'mdxJsxFlowElement' ? 'paragraph' : 'strong',
            children: node.children.map(sanitizeNode).filter(Boolean),
          }
        }
        return null
      }

      if (Array.isArray(node.attributes)) {
        node.attributes = node.attributes.filter((attr: any) => {
          if (!attr || attr.type !== 'mdxJsxAttribute') return false
          const attrName = String(attr.name || '')
          if (!attrName) return false
          if (/^on[A-Z]/i.test(attrName)) return false
          if (attrName === 'dangerouslySetInnerHTML') return false
          if (attr.value && typeof attr.value === 'object' && attr.value.type === 'mdxJsxAttributeValueExpression') {
            const estree = attr.value.data?.estree
            if (!estree || !isSafeEstreeNode(estree)) return false
          }
          return true
        })
      }
    }

    if (Array.isArray(node.children)) {
      node.children = node.children.map(sanitizeNode).filter(Boolean)
    }

    return node
  }

  return (tree: any) => {
    sanitizeNode(tree)
  }
}

/**
 * Normalizes prose hazards outside code fences and inline code spans so standard
 * AI research documents with `<250ms`, `<email@domain.com>`, or `<PLACEHOLDER>`
 * compile cleanly as MDX without syntax failures.
 */
export function prepareMdxSource(raw: string): string {
  const input = String(raw || '').replace(/\r\n/g, '\n')
  const lines = input.split('\n')
  let inFence = false
  let fenceChar = ''

  const out = lines.map((line) => {
    const trimmed = line.trimStart()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!inFence) {
        inFence = true
        fenceChar = marker
      } else if (marker === fenceChar) {
        inFence = false
        fenceChar = ''
      }
      return line
    }
    if (inFence) return line

    // Split line by inline code spans so we never touch text inside backticks
    const parts = line.split(/(`[^`]*`)/g)
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part
        let s = part
        // Email autolinks: <foo@bar.com> -> [foo@bar.com](mailto:foo@bar.com)
        s = s.replace(/<([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>/g, '[$1](mailto:$1)')
        // Numeric comparisons without space: <250ms, <=10, <$50 -> &lt;250ms
        s = s.replace(/<(?=[0-9=$€£])/g, '&lt;')
        // Unknown placeholder angle tags like <PROJECT_ID> or <token>
        s = s.replace(/<(\/?)([A-Za-z][A-Za-z0-9_-]*)([^>]*)>/g, (full, slash, tagName) => {
          if (KNOWN_MDX_COMPONENT_NAMES.has(tagName) || ALLOWED_HTML_TAGS.has(tagName.toLowerCase())) {
            return full
          }
          if (slash && (KNOWN_MDX_COMPONENT_NAMES.has(tagName) || ALLOWED_HTML_TAGS.has(tagName.toLowerCase()))) {
            return full
          }
          return full.replace(/</g, '&lt;').replace(/>/g, '&gt;')
        })
        return s
      })
      .join('')
  })

  return out.join('\n')
}

export function extractTocFromMdx(source: string, idPrefix = 'mdx'): MdxTocItem[] {
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n')
  const items: MdxTocItem[] = []
  const seen = new Map<string, number>()
  let inFence = false

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = trimmed.match(/^(#{1,3})\s+(.+?)\s*#*$/)
    if (!match) continue
    const level = match[1].length as 1 | 2 | 3
    const rawText = match[2]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .trim()
    if (!rawText) continue
    const base = slugifyHeading(rawText)
    const count = seen.get(base) || 0
    seen.set(base, count + 1)
    const id = `${idPrefix}-${count === 0 ? base : `${base}-${count + 1}`}`
    items.push({ id, text: rawText, level })
  }

  return items
}

export function estimateReadingMinutes(source: string): number {
  const stripped = String(source || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_#[\]()]/g, ' ')
  const words = stripped.trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / 220))
}

interface CompiledMdxEntry {
  Component: React.ComponentType<{ components?: Record<string, React.ComponentType<any>> }>
  mode: 'mdx' | 'md-fallback'
}

const COMPILE_CACHE = new Map<string, CompiledMdxEntry>()
const MAX_CACHE_ENTRIES = 40

export async function compileResearchMdx(source: string): Promise<CompiledMdxEntry> {
  const cached = COMPILE_CACHE.get(source)
  if (cached) return cached

  const prepared = prepareMdxSource(source)
  let entry: CompiledMdxEntry

  try {
    const mod = await evaluate(prepared, {
      ...(runtime as any),
      format: 'mdx',
      remarkPlugins: [remarkGfm, remarkSafeMdx],
    })
    entry = { Component: mod.default as any, mode: 'mdx' }
  } catch {
    // Graceful fallback to pure GFM Markdown if legacy or malformed JSX breaks MDX parsing
    const mod = await evaluate(source, {
      ...(runtime as any),
      format: 'md',
      remarkPlugins: [remarkGfm],
    })
    entry = { Component: mod.default as any, mode: 'md-fallback' }
  }

  if (COMPILE_CACHE.size >= MAX_CACHE_ENTRIES) {
    const firstKey = COMPILE_CACHE.keys().next().value
    if (firstKey !== undefined) COMPILE_CACHE.delete(firstKey)
  }
  COMPILE_CACHE.set(source, entry)
  return entry
}

class MdxErrorBoundary extends React.Component<
  { fallback: React.ReactNode; resetKey: string; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; resetKey: string; children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (this.state.hasError) return this.props.fallback
    return this.props.children
  }
}

export interface MdxResearchRendererProps {
  source: string
  zenMode?: boolean
  idPrefix?: string
  onTocChange?: (toc: MdxTocItem[]) => void
}

const MdxResearchRenderer: React.FC<MdxResearchRendererProps> = ({
  source,
  zenMode = false,
  idPrefix = 'mdx',
  onTocChange,
}) => {
  const privateMode = usePrivacyMode()
  const effectiveSource = useMemo(
    () => (privateMode ? redactMoneyText(source) : source),
    [source, privateMode]
  )

  const [compiled, setCompiled] = useState<CompiledMdxEntry | null>(
    () => COMPILE_CACHE.get(effectiveSource) || null
  )
  const [compileError, setCompileError] = useState<string | null>(null)

  const toc = useMemo(
    () => extractTocFromMdx(effectiveSource, idPrefix),
    [effectiveSource, idPrefix]
  )

  useEffect(() => {
    onTocChange?.(toc)
  }, [toc, onTocChange])

  useEffect(() => {
    let cancelled = false
    const hit = COMPILE_CACHE.get(effectiveSource)
    if (hit) {
      setCompiled(hit)
      setCompileError(null)
      return
    }
    setCompileError(null)
    compileResearchMdx(effectiveSource)
      .then((res) => {
        if (!cancelled) setCompiled(res)
      })
      .catch((err: any) => {
        if (!cancelled) {
          setCompileError(String(err?.message || 'Unable to render artifact'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [effectiveSource])

  const components = useMemo(
    () => createMdxComponents({ zenMode, idPrefix }),
    [zenMode, idPrefix]
  )

  if (compileError) {
    return (
      <div className="text-xs text-[var(--text)]/90 leading-relaxed whitespace-pre-wrap break-words">
        {effectiveSource}
      </div>
    )
  }

  if (!compiled) {
    return (
      <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-fg">
        <Loader2 className="w-4 h-4 animate-spin text-accent" />
        <span>Rendering artifact...</span>
      </div>
    )
  }

  const Content = compiled.Component

  return (
    <MdxErrorBoundary
      resetKey={`${effectiveSource.length}:${zenMode}`}
      fallback={
        <div className="text-xs text-[var(--text)]/90 leading-relaxed whitespace-pre-wrap break-words">
          {effectiveSource}
        </div>
      }
    >
      <article className="mdx-research-prose min-w-0">
        <Content components={components} />
      </article>
    </MdxErrorBoundary>
  )
}

export default MdxResearchRenderer
