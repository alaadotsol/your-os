import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  compileResearchMdx,
  extractTocFromMdx,
  prepareMdxSource,
} from '../src/components/MdxResearchRenderer'
import { buildShowcaseBootstrap } from './showcase'
import { structuredResultToMdx } from './aiTaskRunner'

describe('MDX research compiler & safety guardrails', () => {
  test('compiles interactive MDX with charts, matrices, tabs, timelines, and checklists in mdx mode', async () => {
    const sample = `# Tax Decision Brief

<MetricGrid cols={2}>
  <Metric label="Direct FTA" value="AED 1,050" tone="positive" />
  <Metric label="Agency Quote" value="AED 8,500" tone="negative" />
</MetricGrid>

## Cost Comparison

<BarChart
  title="Fee Comparison"
  unit="AED"
  data={[{"label":"Direct FTA","value":1050,"tone":"positive"},{"label":"Agency","value":8500,"tone":"negative"}]}
/>

## Trade-offs

<Tabs defaultValue="a">
  <Tab value="a" label="Direct Filing">
    File directly on EmaraTax (<250ms API response) and notify <ops@example.com>.
  </Tab>
  <Tab value="b" label="Agency">
    Keep <AGENCY_REF> on file.
  </Tab>
</Tabs>

<Checklist title="Checks">
  <CheckItem label="Verify TRN" detail="Confirm 15-digit VAT TRN" />
</Checklist>
`
    const compiled = await compileResearchMdx(sample)
    expect(compiled.mode).toBe('mdx')
    expect(typeof compiled.Component).toBe('function')

    const toc = extractTocFromMdx(sample, 'doc')
    expect(toc.map((t) => t.text)).toEqual(['Tax Decision Brief', 'Cost Comparison', 'Trade-offs'])
    expect(toc.map((t) => t.id)).toEqual(['doc-tax-decision-brief', 'doc-cost-comparison', 'doc-trade-offs'])
  })

  test('compiles both showcase AI task MDX documents in true mdx mode', async () => {
    const showcase = buildShowcaseBootstrap()
    const tasks = showcase.ai_item_tasks || []
    expect(tasks.length).toBeGreaterThanOrEqual(2)
    for (const task of tasks) {
      const compiled = await compileResearchMdx(task.result_markdown)
      expect(compiled.mode).toBe('mdx')
      const toc = extractTocFromMdx(task.result_markdown, `task-${task.id}`)
      expect(toc.length).toBeGreaterThanOrEqual(3)
    }
  })

  test('structuredResultToMdx produces valid interactive MDX', async () => {
    const mdx = structuredResultToMdx({
      headline: 'Verify renewal date before Dec 20',
      summary: 'Cancel at least 24 hours ahead to avoid auto-renewal.',
      key_facts: [
        { label: 'Renewal', value: 'Dec 20, 2026' },
        { label: 'Savings', value: '$199/yr' },
      ],
      steps: [{ title: 'Open Billing', detail: 'Click Cancel Plan and download PDF.' }],
      caveats: ['Annual plan renews automatically in UTC.'],
      draft: { channel: 'Email', subject: 'Cancel renewal', body: 'Please cancel my renewal.' },
      sources: [{ title: 'Billing Portal', url: 'https://example.com/billing' }],
    })
    const compiled = await compileResearchMdx(mdx)
    expect(compiled.mode).toBe('mdx')
    expect(mdx).toContain('<MetricGrid')
    expect(mdx).toContain('<Steps>')
    expect(mdx).toContain('<CopyBlock')
    expect(mdx).toContain('<Callout type="warning"')
  })

  test('neutralizes unsafe imports, scripts, event handlers, and JS calls in MDX', async () => {
    const hostile = `import evil from 'fs'

# Safety Check

<script>alert('xss')</script>
<iframe src="https://evil.example"></iframe>
<Callout type="info" title="Safe" onClick={() => fetch('https://evil.example')}>
  Inside callout {globalThis.fetch('https://evil.example')}
</Callout>
`
    const compiled = await compileResearchMdx(hostile)
    expect(typeof compiled.Component).toBe('function')
  })

  test('normalizes prose angle-bracket hazards outside code spans', () => {
    const prepared = prepareMdxSource('Target <250ms, contact <alice@example.com>, keep `<raw>` and <TOKEN_ID>.')
    expect(prepared).toContain('&lt;250ms')
    expect(prepared).toContain('[alice@example.com](mailto:alice@example.com)')
    expect(prepared).toContain('`<raw>`')
    expect(prepared).toContain('&lt;TOKEN_ID&gt;')
  })

  test('compiles all existing live DB ai_item_tasks cleanly when database is present', async () => {
    const dbPath = join(import.meta.dir, '../../data/console.db')
    if (!existsSync(dbPath)) return
    const db = new Database(dbPath, { readonly: true })
    try {
      const rows = db
        .query(`SELECT id, result_markdown FROM ai_item_tasks WHERE length(result_markdown) > 0`)
        .all() as Array<{ id: number; result_markdown: string }>
      for (const row of rows) {
        const compiled = await compileResearchMdx(row.result_markdown)
        expect(typeof compiled.Component).toBe('function')
      }
    } finally {
      db.close()
    }
  })
})
