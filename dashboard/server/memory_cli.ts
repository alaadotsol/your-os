import { readFileSync } from 'node:fs'
import { getDb } from './db'
import { buildAnticipationBrief, scoreAnticipationBriefWithDecisionModel } from './anticipation'
import { harvestRecentConversationIntentions } from './conversationHarvester'
import {
  backfillFromConsoleDb,
  buildLifeMapTree,
  exportAsrLexicon,
  extractProductEvolutionBrief,
  getEntityDossier,
  getMemoryDb,
  getTimePartitions,
  lintMemory,
  listLexiconTerms,
  runMemoryConsolidation,
  searchMemory,
  seedCoreEntitiesAndEvolution,
  syncVaultMirror,
  upsertLexiconTerm,
  type ConsolidatePayload,
  type UpsertLexiconTermInput,
} from './memory'

function argVal(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  if (idx === -1 || idx + 1 >= args.length) return undefined
  const val = args[idx + 1]
  return val.startsWith('--') ? undefined : val
}

async function main() {
  const args = process.argv.slice(2)
  const consoleDb = getDb()
  const memDb = getMemoryDb()
  seedCoreEntitiesAndEvolution(memDb)

  if (args.includes('--backfill')) {
    console.log(JSON.stringify(backfillFromConsoleDb(consoleDb, memDb), null, 2))
    return
  }

  if (args.includes('--harvest-conversations')) {
    const lookbackDays = Number(argVal(args, '--days') || 14)
    const maxConversations = Number(argVal(args, '--max') || 40)
    console.log(
      JSON.stringify(
        harvestRecentConversationIntentions(memDb, {
          lookbackDays,
          maxConversations,
        }),
        null,
        2
      )
    )
    return
  }

  if (args.includes('--anticipation')) {
    const horizonHours = Number(argVal(args, '--horizon-hours') || 72)
    const unlockLookbackHours = Number(argVal(args, '--unlock-hours') || 48)
    let brief = buildAnticipationBrief(consoleDb, memDb, {
      horizonHours,
      unlockLookbackHours,
    })
    if (args.includes('--score')) {
      brief = await scoreAnticipationBriefWithDecisionModel(brief)
    }
    console.log(JSON.stringify(brief, null, 2))
    return
  }

  if (args.includes('--sync-vault')) {
    console.log(JSON.stringify(syncVaultMirror(memDb), null, 2))
    return
  }

  if (args.includes('--life-map')) {
    console.log(JSON.stringify(buildLifeMapTree(consoleDb, memDb), null, 2))
    return
  }

  if (args.includes('--search')) {
    const query = argVal(args, '--search') || ''
    const res = searchMemory(memDb, {
      query,
      source: argVal(args, '--source'),
      domain: argVal(args, '--domain'),
      entity: argVal(args, '--entity'),
      after: argVal(args, '--after'),
      before: argVal(args, '--before'),
      as_of: argVal(args, '--as-of'),
      include_superseded: args.includes('--include-superseded'),
      limit: Number(argVal(args, '--limit') || 12),
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (args.includes('--dossier')) {
    const target = argVal(args, '--dossier') || ''
    const dossier = getEntityDossier(memDb, target)
    if (!dossier) {
      console.log(JSON.stringify({ found: false, query: target }, null, 2))
      return
    }
    console.log(JSON.stringify({ found: true, dossier }, null, 2))
    return
  }

  if (args.includes('--episode')) {
    const epId = argVal(args, '--episode') || ''
    const row = memDb.query('SELECT * FROM episodes WHERE id = ?').get(epId)
    console.log(JSON.stringify({ found: Boolean(row), episode: row || null }, null, 2))
    return
  }

  if (args.includes('--claims')) {
    const status = argVal(args, '--status')
    const domain = argVal(args, '--domain')
    const type = argVal(args, '--type')
    const where: string[] = ['1=1']
    const params: any[] = []
    if (status) {
      where.push('status = ?')
      params.push(status)
    }
    if (domain) {
      where.push('domain = ?')
      params.push(domain)
    }
    if (type) {
      where.push('epistemic_type = ?')
      params.push(type)
    }
    const rows = memDb
      .query(`SELECT * FROM memory_claims WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 100`)
      .all(...params)
    console.log(JSON.stringify({ count: rows.length, claims: rows }, null, 2))
    return
  }

  if (args.includes('--partitions')) {
    const gran = argVal(args, '--granularity') === 'month' ? 'month' : 'week'
    const source = argVal(args, '--source')
    console.log(JSON.stringify(getTimePartitions(memDb, gran, source), null, 2))
    return
  }

  if (args.includes('--lint')) {
    console.log(JSON.stringify(lintMemory(consoleDb, memDb), null, 2))
    return
  }

  if (args.includes('--evolution-brief')) {
    console.log(JSON.stringify(extractProductEvolutionBrief(consoleDb, memDb), null, 2))
    return
  }

  if (args.includes('--lexicon')) {
    const format = (argVal(args, '--format') || 'json').toLowerCase()
    const category = argVal(args, '--category')
    const exported = exportAsrLexicon(memDb, { category })
    if (format === 'assemblyai' || format === 'stt37') {
      console.log(JSON.stringify(exported.assemblyai_stt_37_config, null, 2))
      return
    }
    if (format === 'whisper') {
      console.log(exported.whisper_prompt)
      return
    }
    if (format === 'markdown' || format === 'md') {
      console.log(exported.markdown)
      return
    }
    if (format === 'deepgram') {
      console.log(JSON.stringify(exported.deepgram_keyterms, null, 2))
      return
    }
    console.log(JSON.stringify({ ...exported, terms: listLexiconTerms(memDb, { category }) }, null, 2))
    return
  }

  if (args.includes('--lexicon-add')) {
    const fileArg = argVal(args, '--lexicon-add')
    const raw = !fileArg || fileArg === '-' ? await Bun.stdin.text() : readFileSync(fileArg, 'utf-8')
    const parsed = JSON.parse(raw) as UpsertLexiconTermInput | UpsertLexiconTermInput[]
    const list = Array.isArray(parsed) ? parsed : [parsed]
    const results = list.map((item) => upsertLexiconTerm(memDb, { ...item, source: item.source || 'cli' }))
    syncVaultMirror(memDb)
    console.log(JSON.stringify({ ok: true, count: results.length, results }, null, 2))
    return
  }

  if (args.includes('--consolidate')) {
    const fileArg = argVal(args, '--consolidate')
    const raw = !fileArg || fileArg === '-' ? await Bun.stdin.text() : readFileSync(fileArg, 'utf-8')
    const payload = JSON.parse(raw) as ConsolidatePayload
    console.log(JSON.stringify(runMemoryConsolidation(memDb, payload), null, 2))
    return
  }

  console.error(
    'Usage: bun run memory_cli.ts [--backfill | --harvest-conversations | --anticipation | --life-map | --search "<q>" | --dossier <entity> | --episode <id> | --claims | --partitions | --lint | --evolution-brief | --lexicon [--format assemblyai|json|whisper|deepgram|md] | --lexicon-add <file|-> | --sync-vault | --consolidate <file|->]'
  )
  process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
