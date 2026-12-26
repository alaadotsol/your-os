import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  exportAsrLexicon,
  getEntityDossier,
  getMemoryDb,
  searchMemory,
  seedCoreEntitiesAndEvolution,
  syncVaultMirror,
  upsertClaim,
  upsertEntity,
  upsertEpisode,
  upsertLexiconTerm,
} from './memory'

interface EvalResult {
  axis: string
  name: string
  passed: boolean
  detail: string
}

function runEvals(): EvalResult[] {
  const results: EvalResult[] = []
  const tempDir = mkdtempSync(join(tmpdir(), 'youros-mem-eval-'))
  const memDb = getMemoryDb(join(tempDir, 'eval_memory.db'))
  seedCoreEntitiesAndEvolution(memDb)

  try {
    // Seed synthetic entities & static invariants for isolated verification
    upsertEntity(memDb, {
      id: 'person:alex_rivera',
      entity_type: 'person',
      pillar: 'life',
      canonical_name: 'Alex Rivera',
      dossier_summary: 'Software engineer at PulseStack, founder of Northstar Labs, partner to Lina Chen.',
      aliases: ['alex', '@alexdev', 'alex@example.com', 'alex@pulsestack.example'],
    })
    upsertEntity(memDb, {
      id: 'person:jordan_patel',
      entity_type: 'person',
      pillar: 'money',
      canonical_name: 'Jordan Patel',
      dossier_summary: 'Contractor receiving pass-through payouts routed through Northstar Labs (always tagged pt = 1).',
      aliases: ['jordan', '@jordan_ops'],
    })
    upsertEntity(memDb, {
      id: 'legal_entity:primary_company',
      entity_type: 'legal_entity',
      pillar: 'money',
      canonical_name: 'Northstar Labs LLC',
      dossier_summary: 'Primary consulting entity (Tax ID 109900112233445).',
      aliases: ['northstar', 'northstar labs', '109900112233445'],
    })
    upsertClaim(memDb, {
      id: 'inv_northstar_tax_id',
      epistemic_type: 'rule',
      domain: 'finance',
      subject_entity_id: 'legal_entity:primary_company',
      predicate: 'corporate_tax_id',
      claim_text: 'Northstar Labs LLC corporate tax ID is 109900112233445.',
      valid_from: '2025-10-01',
      conflict_policy: 'static_invariant',
      origin_class: 'owner_explicit',
      status: 'active',
    })
    upsertClaim(memDb, {
      id: 'inv_passthrough_rule',
      epistemic_type: 'rule',
      domain: 'finance',
      subject_entity_id: 'person:jordan_patel',
      predicate: 'passthrough_ownership',
      claim_text: '100% of contractor pass-through inflows for Jordan Patel must always carry pt = 1.',
      valid_from: '2025-10-01',
      conflict_policy: 'static_invariant',
      origin_class: 'owner_explicit',
      status: 'active',
    })

    // 1. Extraction & Natural-Language FTS5 OR Query (No implicit-AND 0-hit failure!)
    upsertEpisode(memDb, {
      id: 'ep_lisbon_call',
      source: 'heypocket',
      title: 'Debrief after tax advisor Lisbon intro',
      observed_at: '2026-12-10T14:00:00Z',
      participants: ['Alex Rivera', 'Lina Chen'],
      tags: ['lisbon', 'tax', 'relocation'],
      raw_content: 'Spoke with Elena and Marco. Lina wants to visit Porto at least once per month, which means we must track exact 183-day presence carefully before triggering residency rules.',
      canonical_en: 'Spoke with Elena and Marco. Lina wants to visit Porto at least once per month, which means we must track exact 183-day presence carefully before triggering residency rules.',
    })
    const nlSearch = searchMemory(memDb, { query: 'Who mentioned Porto visits affecting Lisbon 183 day presence?' })
    results.push({
      axis: 'Information Extraction & NL FTS5',
      name: 'Natural-language question retrieves verbatim voice episode (no implicit-AND collapse)',
      passed: nlSearch.episodes.some((e) => e.id === 'ep_lisbon_call'),
      detail: `matched=${nlSearch.episodes.length}, fts=${nlSearch.fts_expression}`,
    })

    // 2. Multi-Session Entity Alias Resolution (2.0x boost)
    upsertEpisode(memDb, {
      id: 'ep_jordan_wa',
      source: 'whatsapp',
      title: 'Jordan December payroll split confirmation',
      observed_at: '2026-12-11T10:00:00Z',
      participants: ['Jordan', 'Alex'],
      raw_content: 'Jordan confirmed the December contractor wire of $12k covers both his and team payroll.',
      canonical_en: 'Jordan confirmed the December contractor wire of $12k covers both his and team payroll.',
    })
    const aliasSearch = searchMemory(memDb, { query: '@jordan_ops payroll ownership' })
    const resolvedJordan = aliasSearch.matched_entities.some((e) => e.id === 'person:jordan_patel')
    const foundRule = aliasSearch.claims.some((c) => c.id === 'inv_passthrough_rule')
    results.push({
      axis: 'Multi-Session Entity Aliasing',
      name: 'Handle @jordan_ops resolves to Jordan Patel and retrieves pt=1 rule',
      passed: resolvedJordan && foundRule,
      detail: `resolved=${resolvedJordan}, foundRule=${foundRule}`,
    })

    // 3. Bi-Temporal Knowledge Updates (Dynamic LWW Supersession without Deleting History)
    const c1 = upsertClaim(memDb, {
      id: 'claim_rent_y1',
      epistemic_type: 'world_fact',
      domain: 'life',
      subject_entity_id: 'person:alex_rivera',
      predicate: 'residence_rent_usd',
      claim_text: 'Austin Apartment 306 Year 1 rent was $28,000.',
      valid_from: '2025-11-21',
      conflict_policy: 'dynamic_lww',
      origin_class: 'primary_source',
    })
    const c2 = upsertClaim(memDb, {
      id: 'claim_rent_y2',
      epistemic_type: 'world_fact',
      domain: 'life',
      subject_entity_id: 'person:alex_rivera',
      predicate: 'residence_rent_usd',
      claim_text: 'Austin Apartment 306 Year 2 rent is $30,000 (prepaid 2026-11-21).',
      valid_from: '2026-11-21',
      conflict_policy: 'dynamic_lww',
      origin_class: 'primary_source',
    })
    const y1AsOf = searchMemory(memDb, { query: 'Austin residence rent', as_of: '2026-03-01', include_superseded: true })
    const currentRent = searchMemory(memDb, { query: 'Austin residence rent' })
    const y1Preserved = y1AsOf.claims.some((c) => c.id === 'claim_rent_y1')
    const onlyY2Active =
      currentRent.claims.some((c) => c.id === 'claim_rent_y2' && c.status === 'active') &&
      !currentRent.claims.some((c) => c.id === 'claim_rent_y1' && c.status === 'active')
    results.push({
      axis: 'Bi-Temporal Knowledge Update',
      name: 'Dynamic update supersedes old claim non-destructively while as-of historical query still recalls Year 1',
      passed: c1.status === 'active' && c2.superseded_ids.includes('claim_rent_y1') && y1Preserved && onlyY2Active,
      detail: `superseded=${JSON.stringify(c2.superseded_ids)}, y1Preserved=${y1Preserved}, onlyY2Active=${onlyY2Active}`,
    })

    // 4. Static Invariant Protection (MemConflict Static Conflict Defense!)
    const badOverwrite = upsertClaim(memDb, {
      id: 'claim_bad_tax_id_rumor',
      epistemic_type: 'world_fact',
      domain: 'finance',
      subject_entity_id: 'legal_entity:primary_company',
      predicate: 'corporate_tax_id',
      claim_text: 'Someone in a voice note guessed Northstar tax ID is 999999999999999.',
      valid_from: '2026-12-12',
      supersedes_claim_id: 'inv_northstar_tax_id',
      origin_class: 'primary_source',
    })
    const taxIdRow = memDb.query("SELECT status, claim_text FROM memory_claims WHERE id = 'inv_northstar_tax_id'").get() as any
    results.push({
      axis: 'Static Invariant Conflict Guard',
      name: 'Casual transcript cannot overwrite owner_explicit static_invariant tax ID (flags contradicted instead)',
      passed: badOverwrite.static_conflict_blocked && badOverwrite.status === 'contradicted' && taxIdRow?.status === 'active',
      detail: `blocked=${badOverwrite.static_conflict_blocked}, rumorStatus=${badOverwrite.status}, taxIdStatus=${taxIdRow?.status}`,
    })

    // 5. Anti-Loop Provisional Gate & Independent Corroboration Promotion
    const inferred1 = upsertClaim(memDb, {
      id: 'claim_inferred_coffee',
      epistemic_type: 'preference',
      domain: 'life',
      subject_entity_id: 'person:alex_rivera',
      predicate: 'morning_routine',
      claim_text: 'Alex prefers deep work blocks before 11:00 local time.',
      origin_class: 'agent_inferred',
      evidence_episode_ids: ['ep_lisbon_call'],
    })
    const inferred2 = upsertClaim(memDb, {
      id: 'claim_inferred_coffee',
      epistemic_type: 'preference',
      domain: 'life',
      subject_entity_id: 'person:alex_rivera',
      predicate: 'morning_routine',
      claim_text: 'Alex prefers deep work blocks before 11:00 local time.',
      origin_class: 'agent_inferred',
      evidence_episode_ids: ['ep_jordan_wa'],
    })
    results.push({
      axis: 'Anti-Loop Provisional Gate',
      name: 'Single agent inference starts provisional and promotes to active only upon 2nd independent episode',
      passed: inferred1.status === 'provisional' && inferred2.status === 'active',
      detail: `first=${inferred1.status}, after_2nd_evidence=${inferred2.status}`,
    })

    // 6. Abstention on Unknown / Non-Existent Premise + Vault Mirror Compilation
    const unknownSearch = searchMemory(memDb, { query: 'quantum submarine license plate zimbabwe' })
    const vaultRes = syncVaultMirror(memDb, join(tempDir, 'vault'))
    const dossier = getEntityDossier(memDb, 'Northstar Labs')
    results.push({
      axis: 'Abstention & Vault Mirror',
      name: 'Unknown premise returns 0 false hits and Two-Layer Vault compiles cleanly',
      passed:
        unknownSearch.episodes.length === 0 &&
        unknownSearch.claims.length === 0 &&
        vaultRes.files_written >= 6 &&
        Boolean(dossier?.active_claims.some((c) => c.id === 'inv_northstar_tax_id')),
      detail: `falseEpisodes=${unknownSearch.episodes.length}, falseClaims=${unknownSearch.claims.length}, vaultFiles=${vaultRes.files_written}`,
    })

    // 7. ASR & Jargon Lexicon (Dedup, Mishearing Merge, Manual-Edit Guard, AssemblyAI-STT-3.7 Budget)
    const l1 = upsertLexiconTerm(memDb, {
      term: 'ZeroSwap',
      category: 'domain_jargon',
      mishearings: ['Zero swap'],
      boost_weight: 9,
      source: 'manual',
    })
    const l2 = upsertLexiconTerm(memDb, {
      term: 'zeroswap',
      category: 'tech_infra',
      mishearings: ['Hero swap'],
      boost_weight: 3,
      source: 'ai_sync',
    })
    upsertLexiconTerm(memDb, {
      term: 'PulseStack',
      category: 'work',
      mishearings: ['Pulse stack'],
      boost_weight: 8,
      source: 'manual',
    })
    const exportedLex = exportAsrLexicon(memDb)
    const zeroSwapRow = exportedLex.post_asr_correction_map.find((x) => x.canonical === 'ZeroSwap')
    const cfg = exportedLex.assemblyai_stt_37_config as any
    const maxPhraseWords = Math.max(0, ...cfg.keyterms_prompt.map((k: string) => k.split(/\s+/).length))
    results.push({
      axis: 'ASR & Jargon Lexicon (AssemblyAI-STT-3.7)',
      name: 'Deduplicates, merges mishearings, enforces AssemblyAI-STT-3.7 keyterms_prompt (<=1000 words, <=6 words/term, no prompt collision)',
      passed:
        l1.id === l2.id &&
        l2.seen_count === 2 &&
        zeroSwapRow?.priority === 9 &&
        Boolean(zeroSwapRow?.mishearings.includes('Zero swap') && zeroSwapRow?.mishearings.includes('Hero swap')) &&
        Array.isArray(cfg.speech_models) &&
        cfg.speech_models[0] === 'assemblyai-stt-3-7' &&
        !('prompt' in cfg) &&
        maxPhraseWords <= 6 &&
        exportedLex.assemblyai_word_budget_used <= 1000 &&
        exportedLex.total_active_terms >= 2,
      detail: `terms=${exportedLex.total_active_terms}, keyterms=${exportedLex.assemblyai_keyterms_count}, words=${exportedLex.assemblyai_word_budget_used}/1000, maxPhraseWords=${maxPhraseWords}`,
    })
  } finally {
    memDb.close()
    rmSync(tempDir, { recursive: true, force: true })
  }

  return results
}

const results = runEvals()
const passed = results.filter((r) => r.passed).length
console.log(JSON.stringify({ passed, total: results.length, all_passed: passed === results.length, results }, null, 2))
if (passed !== results.length) {
  process.exit(1)
}
