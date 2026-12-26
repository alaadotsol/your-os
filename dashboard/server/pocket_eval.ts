#!/usr/bin/env bun
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initMemorySchema, listLexiconTerms, seedCoreEntitiesAndEvolution } from './memory'
import {
  archiveAudioAsOpus,
  buildAssemblyAiRequestBody,
  buildElevenLabsKeyterms,
  chunkUtterancesForStage2,
  detectFfmpeg,
  getPocketAbScoreboard,
  hasRepetitionLoop,
  ingestHeyPocketWebhookPayload,
  initPocketSchema,
  namespaceSpeakers,
  selectTopLexiconForClip,
  sliceAudioChunk,
  Stage1Utterance,
  stripTranscriptLinePrefixes,
  validateStage2Chunk,
  verifyHeyPocketWebhookSignature,
  votePocketRecording,
} from './pocket'
import {
  buildWhatsAppVoiceTitle,
  resolveWhatsAppSpeakerName,
  shouldAutoTranscribeWhatsAppVoiceNote,
} from './whatsapp_voice'
import {
  cosineSimilarity,
  getVoiceprintOverview,
  getVoiceprintRuntimeStatus,
  initVoiceprintSchema,
  l2Normalize,
  OWNER_SPEAKER_NAME,
  resolveOwnerFromClusterEmbeddings,
  resolveSpeakersFromClusterEmbeddings,
  saveVoiceprintSample,
  scoreEmbeddingAgainstBank,
  trainVoiceprintFromTrustedSingleSpeakerAudio,
} from './voiceprint'
import { createHmac } from 'node:crypto'

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
}

async function run() {
  let passed = 0
  const check = (name: string, fn: () => void) => {
    fn()
    passed += 1
    console.log(`[PASS] ${name}`)
  }

  // 1. In-memory DB schema + seeded lexicon
  const memDb = new Database(':memory:')
  initMemorySchema(memDb)
  seedCoreEntitiesAndEvolution(memDb)
  initPocketSchema(memDb)
  const allTerms = listLexiconTerms(memDb, { activeOnly: true })
  assert(allTerms.length >= 80, `Expected >=80 seeded lexicon terms, got ${allTerms.length}`)

  // 2. Speaker namespacing (prevents cross-recording entity merging)
  check('Speaker namespacing isolates anonymous speakers per episode while preserving named speakers', () => {
    const utt: Stage1Utterance[] = [
      { speaker: 'A', start_ms: 0, end_ms: 4000, text: 'Salam, let us check PulseStack.' },
      { speaker: 'B', start_ms: 4200, end_ms: 9000, text: 'Yes checking ClickHouse now.' },
      { speaker: 'Lina Mansouri', start_ms: 9500, end_ms: 14000, text: 'Are we booking Lisbon?' },
    ]
    const ns1 = namespaceSpeakers(utt, 'pocket:rec_1111aaaa')
    const ns2 = namespaceSpeakers(utt, 'pocket:rec_2222bbbb')
    assert(ns1[0].speaker === 'speaker_A_ep_rec-1111', `Unexpected ns1[0]: ${ns1[0].speaker}`)
    assert(ns1[1].speaker === 'speaker_B_ep_rec-1111', `Unexpected ns1[1]: ${ns1[1].speaker}`)
    assert(ns1[2].speaker === 'Lina Mansouri', `Named speaker should be preserved, got ${ns1[2].speaker}`)
    assert(ns1[0].speaker !== ns2[0].speaker, 'Different episodes must have distinct anonymous speaker namespaces')
  })

  // 3. Utterance-aligned 2-4 minute audio chunking
  check('Utterance-aligned chunker bounds every chunk within 2-4 min windows and splits long monologues', () => {
    // 11 minutes of alternating utterances (every 30s)
    const utts: Stage1Utterance[] = []
    for (let i = 0; i < 22; i++) {
      utts.push({
        speaker: i % 2 === 0 ? 'speaker_A_ep_test' : 'speaker_B_ep_test',
        start_ms: i * 30_000,
        end_ms: (i + 1) * 30_000 - 500,
        text: `Turn ${i + 1} discussing ClickHouse and Northstar Labs.`,
      })
    }
    const chunks = chunkUtterancesForStage2(utts, 22 * 30_000)
    assert(chunks.length >= 3 && chunks.length <= 5, `Expected 3-5 chunks for 11m clip, got ${chunks.length}`)
    for (const c of chunks) {
      assert(c.padded_duration_sec <= 246, `Chunk ${c.index} exceeded 4m bound: ${c.padded_duration_sec}s`)
      assert(c.utterances.length > 0, `Chunk ${c.index} had 0 utterances`)
    }

    // Long single 9-minute uninterrupted utterance must also be hard-split
    const monologue: Stage1Utterance[] = [
      {
        speaker: 'speaker_A_ep_mono',
        start_ms: 0,
        end_ms: 540_000,
        text: Array.from({ length: 120 }, (_, i) => `word${i}`).join(' '),
      },
    ]
    const monoChunks = chunkUtterancesForStage2(monologue, 540_000)
    assert(monoChunks.length === 3, `Expected 3 slices for 9m monologue, got ${monoChunks.length}`)
  })

  // 4. Per-clip Top 15-30 Lexicon Pruner (avoids Audio LLM distractor cliff)
  check('Per-clip lexicon pruner stays <=28 terms and surfaces misheard jargon first', () => {
    const syntheticLexicon = [
      ...allTerms,
      { id: 'syn_1', term: 'Northstar Labs', term_lower: 'northstar labs', category: 'finance_tax', language: 'en', pronunciation_hint: '', mishearings: ['North Star Lab'], context_note: '', boost_weight: 10, seen_count: 5, source: 'seed', active: true, first_seen_at: '', last_seen_at: '', updated_at: '' },
      { id: 'syn_2', term: 'Helius', term_lower: 'helius', category: 'tech_infra', language: 'en', pronunciation_hint: '', mishearings: ['Helios'], context_note: '', boost_weight: 9, seen_count: 5, source: 'seed', active: true, first_seen_at: '', last_seen_at: '', updated_at: '' },
      { id: 'syn_3', term: 'Jito', term_lower: 'jito', category: 'tech_infra', language: 'en', pronunciation_hint: '', mishearings: ['Gito'], context_note: '', boost_weight: 9, seen_count: 5, source: 'seed', active: true, first_seen_at: '', last_seen_at: '', updated_at: '' },
      { id: 'syn_4', term: 'Solana', term_lower: 'solana', category: 'tech_infra', language: 'en', pronunciation_hint: '', mishearings: ['Salana'], context_note: '', boost_weight: 9, seen_count: 5, source: 'seed', active: true, first_seen_at: '', last_seen_at: '', updated_at: '' },
      { id: 'syn_5', term: 'Lina Mansouri', term_lower: 'lina mansouri', category: 'personal', language: 'en', pronunciation_hint: '', mishearings: ['Lena Mansory'], context_note: '', boost_weight: 9, seen_count: 5, source: 'seed', active: true, first_seen_at: '', last_seen_at: '', updated_at: '' },
    ] as any
    const draft =
      'Wach we checked North Star Lab and Helios RPC with Gito bundles on Salana while talking to Lena Mansory'
    const pruned = selectTopLexiconForClip(syntheticLexicon, { draftText: draft, title: 'Daily standup' })
    assert(pruned.length >= 5 && pruned.length <= 28, `Expected 5-28 pruned terms, got ${pruned.length}`)
    const names = new Set(pruned.map((p) => p.term))
    assert(names.has('Northstar Labs'), 'Should surface Northstar Labs from mishearing "North Star Lab"')
    assert(names.has('Helius'), 'Should surface Helius from mishearing "Helios"')
    assert(names.has('Jito'), 'Should surface Jito from mishearing "Gito"')
    assert(names.has('Solana'), 'Should surface Solana from mishearing "Salana"')
    assert(names.has('Lina Mansouri'), 'Should surface Lina Mansouri from mishearing "Lena Mansory"')
  })

  // 5. Stage-2 Repetition Loop & Length-Ratio Circuit Breaker
  check('Stage-2 circuit breaker catches repetition loops and severe length truncation/hallucination', () => {
    const draft: Stage1Utterance[] = [
      {
        speaker: 'speaker_A_ep_1',
        start_ms: 0,
        end_ms: 15000,
        text: 'We need to ship router v2 today and verify the ClickHouse metrics before calling Sami and Maya about the deployment timeline.',
      },
    ]

    // Healthy mixed Darija+EN output passes
    const good = validateStage2Chunk(
      draft,
      [
        {
          speaker: 'speaker_A_ep_1',
          text: 'خاصنا نطلقو router-v2 اليوم و نتحققو من ClickHouse metrics قبل ما نعيطو ل Sami و Maya على deployment timeline.',
        },
      ],
      [
        {
          speaker: 'speaker_A_ep_1',
          text: 'We need to ship router-v2 today and verify the ClickHouse metrics before calling Sami and Maya about the deployment timeline.',
        },
      ]
    )
    assert(good.ok, `Valid mixed-script chunk rejected: ${good.reason}`)

    // Looping hallucination fails
    const loopyText =
      'We need to ship and then we check and then we check and then we check and then we check and then we check and then we check.'
    assert(hasRepetitionLoop(loopyText), 'Expected repetition loop detection to trigger')
    const badLoop = validateStage2Chunk(
      draft,
      [{ speaker: 'speaker_A_ep_1', text: loopyText }],
      [{ speaker: 'speaker_A_ep_1', text: loopyText }]
    )
    assert(!badLoop.ok, 'Circuit breaker should reject repetition loops')

    // Truncated output fails
    const badShort = validateStage2Chunk(
      draft,
      [{ speaker: 'speaker_A_ep_1', text: 'Ship today.' }],
      [{ speaker: 'speaker_A_ep_1', text: 'Ship today.' }]
    )
    assert(!badShort.ok, 'Circuit breaker should reject severely truncated output')
  })

  // 6. Provider Payload Sanitizers (AssemblyAI-STT-3.7 & ElevenLabs Scribe v3)
  check('AssemblyAI-STT-3.7 omits mutually exclusive prompt and ElevenLabs sanitizes keyterms', () => {
    const asmBody = buildAssemblyAiRequestBody('https://cdn.assemblyai.com/test.opus', ['PulseStack', 'Northstar Labs'])
    assert(Array.isArray(asmBody.speech_models) && asmBody.speech_models[0] === 'assemblyai-stt-3-7', 'Must use speech_models array with assemblyai-stt-3-7')
    assert(!('prompt' in asmBody), 'Must NEVER include prompt alongside keyterms_prompt')
    assert(!('speech_model' in asmBody), 'Must NOT include deprecated singular speech_model')

    const elTerms = buildElevenLabsKeyterms(allTerms)
    assert(elTerms.length >= 60 && elTerms.length <= 95, `Expected 60-95 ElevenLabs keyterms (<=95 avoids >100-term WER degradation), got ${elTerms.length}`)
    for (const t of elTerms) {
      assert(t.length <= 50, `ElevenLabs keyterm > 50 chars: ${t}`)
      assert(t.split(' ').length <= 5, `ElevenLabs keyterm > 5 words: ${t}`)
      assert(!/[<>{}\[\]\\]/.test(t), `ElevenLabs keyterm has forbidden chars: ${t}`)
    }
  })

  // 7. Webhook HMAC-SHA256 (${timestamp}.${rawBody}) + Replay Window + Zero-Duplicate Guard
  check('HeyPocket webhook verifies timestamped HMAC-SHA256, rejects stale replays, and deduplicates multi-event storms', () => {
    const secret = 'whsec_test_secret_123'
    const nowMs = Date.now()
    const payload = JSON.stringify({ event: 'recording.created', recording: { id: 'rec_999' } })
    const sig = createHmac('sha256', secret).update(`${nowMs}.${payload}`).digest('hex')

    assert(verifyHeyPocketWebhookSignature(payload, sig, secret, String(nowMs), nowMs).valid, 'Valid timestamped signature should pass')
    assert(!verifyHeyPocketWebhookSignature(payload + ' ', sig, secret, String(nowMs), nowMs).valid, 'Tampered body must fail')
    assert(!verifyHeyPocketWebhookSignature(payload, '0'.repeat(64), secret, String(nowMs), nowMs).valid, 'Wrong signature must fail')

    // Replay older than 5 minutes must fail
    const oldMs = nowMs - 6 * 60 * 1000
    const oldSig = createHmac('sha256', secret).update(`${oldMs}.${payload}`).digest('hex')
    assert(!verifyHeyPocketWebhookSignature(payload, oldSig, secret, String(oldMs), nowMs).valid, 'Stale >5m replay must fail')

    // Zero-duplicate multi-event storm test
    const first = ingestHeyPocketWebhookPayload(memDb, payload, nowMs)
    assert(first.http_status === 202 && first.should_queue_recording_id === 'rec_999' && !first.duplicate, 'First recording.created should queue once')

    // Exact retry delivery must be ignored
    const retry = ingestHeyPocketWebhookPayload(memDb, payload, nowMs)
    assert(retry.http_status === 200 && retry.duplicate && !retry.should_queue_recording_id, 'Exact retry delivery must be deduplicated')

    // Once recording is marked done with archived audio, subsequent transcription.completed + summary.completed MUST NOT re-queue
    memDb
      .query(`INSERT OR REPLACE INTO pocket_recordings (id, title, recorded_at, audio_path, status, stage1_provider, created_at, updated_at) VALUES (?, ?, ?, ?, 'done', 'assemblyai_37', ?, ?)`)
      .run('pocket:rec_999', 'Test', new Date().toISOString(), 'audio/2026/12/10/test.opus', new Date().toISOString(), new Date().toISOString())
    const followUp = ingestHeyPocketWebhookPayload(
      memDb,
      JSON.stringify({ event: 'transcription.completed', recording: { id: 'rec_999' } }),
      nowMs + 15000
    )
    assert(followUp.http_status === 200 && followUp.duplicate && !followUp.should_queue_recording_id && followUp.action === 'ignored_already_processed', `Follow-up event must be ignored once done, got ${JSON.stringify(followUp)}`)

    // Test ping returns 200 verified
    const ping = ingestHeyPocketWebhookPayload(memDb, JSON.stringify({ event: 'test' }), nowMs + 20000)
    assert(ping.http_status === 200 && ping.action === 'test_verified', 'Test webhook event should return 200 test_verified')
  })

  // 8. A/B Provider Scoring & Winner Recommendation
  check('A/B voting persists per clip, tracks English vs Darija breakdowns, and recommends leader >=60% after 3 decisive votes', () => {
    const abJson = JSON.stringify({
      assemblyai_37: { model_id: 'assemblyai-stt-3-7', text: 'test', latency_ms: 3000 },
      elevenlabs_scribe_v3: { model_id: 'scribe_v3', text: 'test', latency_ms: 900 },
    })
    const ins = memDb.prepare(`
      INSERT INTO pocket_recordings (id, title, recorded_at, status, ab_comparison_json, verbatim_mixed, created_at, updated_at)
      VALUES (?, ?, ?, 'done', ?, ?, ?, ?)
    `)
    const now = new Date().toISOString()
    ins.run('ab:1', 'Clip 1', now, abJson, 'English only clip', now, now)
    ins.run('ab:2', 'Clip 2', now, abJson, 'واش checking PulseStack', now, now)
    ins.run('ab:3', 'Clip 3', now, abJson, 'واش checking Northstar Labs', now, now)
    ins.run('ab:4', 'Clip 4', now, abJson, 'Another clip unvoted', now, now)

    votePocketRecording(memDb, 'ab:1', { vote: 'assemblyai_37', clip_type: 'english', note: 'Cleaner English', logUserAction: false })
    votePocketRecording(memDb, 'ab:2', { vote: 'elevenlabs_scribe_v3', clip_type: 'darija_mixed', note: 'Nailed Darija', logUserAction: false })
    votePocketRecording(memDb, 'ab:3', { vote: 'elevenlabs_scribe_v3', note: 'Auto-detected Darija', logUserAction: false })

    const board = getPocketAbScoreboard(memDb)
    assert(board.total_ab_recordings === 4, `Expected 4 A/B recordings, got ${board.total_ab_recordings}`)
    assert(board.total_voted === 3 && board.unvoted_count === 1, `Expected 3 voted / 1 unvoted, got ${board.total_voted}/${board.unvoted_count}`)
    assert(board.wins.assemblyai_37 === 1 && board.wins.elevenlabs_scribe_v3 === 2, 'Vote tallies mismatch')
    assert(board.win_rate.elevenlabs_scribe_v3 === 67, `Expected 67% win rate, got ${board.win_rate.elevenlabs_scribe_v3}`)
    assert(board.by_clip_type.english.assemblyai_37 === 1, 'English breakdown mismatch')
    assert(board.by_clip_type.darija_mixed.elevenlabs_scribe_v3 === 2, 'Darija breakdown should include auto-detected Arabic clip')
    assert(board.recommended_provider === 'elevenlabs_scribe_v3', `Expected elevenlabs_scribe_v3 recommended, got ${board.recommended_provider}`)
    assert(board.avg_latency_ms.assemblyai_37 === 3000 && board.avg_latency_ms.elevenlabs_scribe_v3 === 900, 'Avg latency mismatch')
  })

  // 9. Local Voiceprint Multi-Prototype + Competitive Margin + Hard-Negative Scoring
  check('Voiceprint multi-prototype scoring enforces threshold, competitive margin, and hard-negative blocking', () => {
    initVoiceprintSchema(memDb)
    // Synthetic orthogonal-ish unit vectors representing Owner (English + Darija) vs Friend vs Stranger
    const makeVec = (a: number, b: number, c: number) => l2Normalize([a, b, c, 0, 0, 0, 0, 0])
    const ownerEn = makeVec(0.95, 0.25, 0.05)
    const ownerDarija = makeVec(0.88, 0.45, 0.05)
    const friend = makeVec(0.20, 0.96, 0.15)
    const stranger = makeVec(0.05, 0.10, 0.99)

    saveVoiceprintSample(memDb, { polarity: 'positive', condition: 'english', source: 'manual_upload', duration_sec: 12, embedding: ownerEn })
    saveVoiceprintSample(memDb, { polarity: 'positive', condition: 'darija_mixed', source: 'manual_upload', duration_sec: 14, embedding: ownerDarija })

    // Clear 2-speaker conversation: Owner (Darija-ish) + Stranger -> labels ONLY speaker_B as Owner
    const probeOwner = makeVec(0.91, 0.38, 0.05)
    const res1 = resolveOwnerFromClusterEmbeddings(
      [
        { speaker: 'speaker_A_ep_1', embedding: stranger, duration_sec: 10, rms_db: -22 },
        { speaker: 'speaker_B_ep_1', embedding: probeOwner, duration_sec: 12, rms_db: -18 },
      ],
      [ownerEn, ownerDarija],
      []
    )
    assert(res1.ownerSpeaker === 'speaker_B_ep_1', `Expected speaker_B_ep_1 as owner, got ${res1.ownerSpeaker}`)
    assert(res1.matches['speaker_B_ep_1'].matched_owner && !res1.matches['speaker_A_ep_1'].matched_owner, 'Only one speaker should match owner')

    // Ambiguous close-margin 2-speaker clip must NOT falsely pick a winner
    const resAmbig = resolveOwnerFromClusterEmbeddings(
      [
        { speaker: 'speaker_A_ep_2', embedding: makeVec(0.92, 0.35, 0.05), duration_sec: 8, rms_db: -18 },
        { speaker: 'speaker_B_ep_2', embedding: makeVec(0.90, 0.39, 0.05), duration_sec: 8, rms_db: -18 },
      ],
      [ownerEn, ownerDarija],
      []
    )
    assert(resAmbig.ownerSpeaker === null, `Ambiguous speakers must not auto-match, got ${resAmbig.ownerSpeaker}`)

    // Hard-negative blocking: if user rejected Friend ("Not me"), similar probe is blocked even if > threshold
    const friendProbe = makeVec(0.55, 0.82, 0.10)
    const blocked = resolveOwnerFromClusterEmbeddings(
      [{ speaker: 'speaker_A_ep_3', embedding: friendProbe, duration_sec: 9, rms_db: -19 }],
      [ownerEn, ownerDarija],
      [friend]
    )
    assert(blocked.ownerSpeaker === null, 'Hard-negative voice must block false acceptance')
    const sc = scoreEmbeddingAgainstBank(friendProbe, [ownerEn, ownerDarija], [friend])
    assert(sc.max_neg_sim > sc.score, 'Expected negative similarity to exceed positive score')
    assert(cosineSimilarity(ownerEn, ownerEn) > 0.999, 'Self cosine similarity must be ~1.0')

    const rt = getVoiceprintRuntimeStatus()
    assert(rt.ready, 'Local WeSpeaker ResNet293-LM ONNX runtime must be ready')
  })

  // 10. Real ffmpeg 24 kbps Opus archival & slice test
  check('Real ffmpeg binary archives 24 kbps Opus and slices 2s window cleanly', () => {
    const ff = detectFfmpeg()
    assert(ff.available, 'ffmpeg must be installed and detected')
    const dir = join(tmpdir(), `pocket-eval-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    try {
      const synthWav = join(dir, 'sample.wav')
      const gen = Bun.spawnSync([
        ff.ffmpeg_path,
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=6',
        '-ar',
        '16000',
        '-ac',
        '1',
        synthWav,
      ])
      assert(gen.exitCode === 0 && existsSync(synthWav), 'Failed to generate synthetic test wav')

      const archived = archiveAudioAsOpus(synthWav, '2026-12-10T06:00:00Z', 'eval-test-clip')
      assert(archived.codec === 'opus_24k', `Expected opus_24k codec, got ${archived.codec}`)
      assert(existsSync(archived.abs_path) && statSync(archived.abs_path).size > 500, 'Archived opus file missing or empty')
      assert(archived.duration_sec >= 5 && archived.duration_sec <= 7, `Expected ~6s duration, got ${archived.duration_sec}s`)

      const sliceOut = join(dir, 'slice.opus')
      const sliced = sliceAudioChunk(archived.abs_path, 1, 3, sliceOut)
      assert(sliced.sliced && existsSync(sliceOut) && statSync(sliceOut).size > 200, 'Failed to slice 3s opus chunk')

      // Clean up test archive from vault
      rmSync(archived.abs_path, { force: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // 11. WhatsApp voice note reuse: exact speaker naming, diarization bypass, policy gating & prefix stripping
  check('WhatsApp voice note pipeline names speakers from WhatsApp, disables diarization, and enforces chat AI policies', () => {
    assert(
      resolveWhatsAppSpeakerName({ from_me: true, sender_name: 'Me', chat_name: 'Dad', chat_type: 'dm' }) === OWNER_SPEAKER_NAME,
      'from_me voice notes must attribute to owner'
    )
    assert(
      resolveWhatsAppSpeakerName({ from_me: false, sender_name: 'Dad', chat_name: 'Dad', chat_type: 'dm' }) === 'Dad',
      'DM contact name must be preserved'
    )
    assert(
      resolveWhatsAppSpeakerName({
        from_me: false,
        sender_name: '1748236263545',
        chat_name: 'Nadia Mansour',
        chat_type: 'dm',
      }) === 'Nadia Mansour',
      'Numeric LID sender in DM must fall back to saved chat contact name'
    )
    assert(
      resolveWhatsAppSpeakerName({
        from_me: false,
        sender_name: 'Karim Haddad',
        chat_name: 'Weekend Padel',
        chat_type: 'group',
      }) === 'Karim Haddad',
      'Group voice note must use group sender name'
    )

    assert(
      buildWhatsAppVoiceTitle({ from_me: true, sender_name: 'Me', chat_name: 'Dad', chat_type: 'dm' }) ===
        `WhatsApp · ${OWNER_SPEAKER_NAME} -> Dad`,
      'Outgoing DM title mismatch'
    )
    assert(
      buildWhatsAppVoiceTitle({
        from_me: false,
        sender_name: 'Karim Haddad',
        chat_name: 'Weekend Padel',
        chat_type: 'group',
      }) === 'WhatsApp · Karim Haddad in Weekend Padel',
      'Group voice note title mismatch'
    )

    // Diarization toggle on AssemblyAI request builder
    const waBody = buildAssemblyAiRequestBody('https://example.com/vn.ogg', ['PulseStack'], { diarize: false })
    assert(waBody.speaker_labels === false, 'WhatsApp single-speaker mode must disable AssemblyAI diarization')
    const pocketBody = buildAssemblyAiRequestBody('https://example.com/hp.opus', ['PulseStack'])
    assert(pocketBody.speaker_labels === true, 'HeyPocket default mode must keep diarization enabled')

    // Policy gating with a real temp audio file
    const tmpAudio = join(tmpdir(), `wa-eval-${Date.now()}.ogg`)
    Bun.write(tmpAudio, new Uint8Array([0, 1, 2, 3]))
    try {
      const baseVn = {
        id: 1,
        account_id: 'morocco',
        chat_jid: '212600000001@s.whatsapp.net',
        chat_name: 'Dad',
        chat_type: 'dm',
        ai_policy: 'default',
        is_muted: false,
        archived: false,
        msg_id: 'M1',
        sender_name: 'Dad',
        from_me: false,
        timestamp_unix: Math.floor(Date.now() / 1000),
        timestamp_iso: new Date().toISOString(),
        audio_path: tmpAudio,
        audio_duration_sec: 32,
      }
      const cfg = {
        whatsapp_voice_enabled: true,
        whatsapp_voice_include_groups: false,
        whatsapp_voice_skip_muted: true,
      }
      assert(shouldAutoTranscribeWhatsAppVoiceNote(baseVn, cfg).allowed, 'Active DM voice note must be allowed')
      assert(!shouldAutoTranscribeWhatsAppVoiceNote({ ...baseVn, ai_policy: 'block' }, cfg).allowed, 'Blocked chat must be skipped')
      assert(!shouldAutoTranscribeWhatsAppVoiceNote({ ...baseVn, is_muted: true }, cfg).allowed, 'Muted chat must be skipped when skip_muted=true')
      assert(
        shouldAutoTranscribeWhatsAppVoiceNote({ ...baseVn, is_muted: true, ai_policy: 'always' }, cfg).allowed,
        'Always-sync policy must override mute'
      )
      assert(
        !shouldAutoTranscribeWhatsAppVoiceNote({ ...baseVn, chat_type: 'group' }, cfg).allowed,
        'Group chat must be skipped when include_groups=false'
      )
      assert(
        shouldAutoTranscribeWhatsAppVoiceNote({ ...baseVn, chat_type: 'group' }, cfg, { force: true }).allowed,
        'Manual force transcribe must override group/mute policy'
      )
    } finally {
      rmSync(tmpAudio, { force: true })
    }

    const stripped = stripTranscriptLinePrefixes('[00:00] Dad: Salam Alex, call me tonight.\n[00:12] Dad: See you!')
    assert(stripped === 'Salam Alex, call me tonight. See you!', `Unexpected stripped text: ${stripped}`)
  })

  // 12. Continuous multi-speaker voiceprint training from WhatsApp + multi-speaker HeyPocket matching
  check('Continuous WhatsApp voiceprint training guards against forwarded/short/outlier clips and resolves multi-speaker HeyPocket chats', () => {
    const vpDb = new Database(':memory:')
    initVoiceprintSchema(vpDb)

    const makeVec = (a: number, b: number, c: number, d = 0, e = 0, f = 0) => {
      const v = new Array<number>(256).fill(0)
      v[0] = a
      v[1] = b
      v[2] = c
      v[3] = d
      v[4] = e
      v[5] = f
      return l2Normalize(v)
    }

    // Realistic cross-session same-speaker cosine (~0.70-0.80) vs different speakers (<0.20)
    const owner1 = makeVec(0.86, 0.12, 0.05, 0.02, 0.48, 0.0)
    const owner2 = makeVec(0.84, 0.14, 0.06, 0.04, -0.35, 0.38)
    const lina1 = makeVec(0.08, 0.86, 0.10, 0.05, 0.48, 0.0)
    const lina2 = makeVec(0.10, 0.84, 0.12, 0.06, -0.35, 0.38)
    const dad1 = makeVec(0.04, 0.10, 0.86, 0.08, 0.48, 0.0)
    const dad2 = makeVec(0.06, 0.12, 0.84, 0.10, -0.35, 0.38)
    const stranger = makeVec(0.02, 0.05, 0.08, 0.99, 0.0, 0.0)

    // Guard checks: forwarded, non-PTT, unnamed/LID, short, quiet must ALL be rejected
    assert(
      !trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:m:fwd1',
        isPtt: true,
        isForwarded: true,
        preExtracted: { embedding: dad1, duration_sec: 12, rms_db: -18 },
      }).trained,
      'Forwarded WhatsApp audio must NOT train voiceprints'
    )
    assert(
      !trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:m:nonptt',
        isPtt: false,
        isForwarded: false,
        preExtracted: { embedding: dad1, duration_sec: 12, rms_db: -18 },
      }).trained,
      'Non-PTT WhatsApp audio files must NOT train voiceprints'
    )
    assert(
      !trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: '1748236263545',
        recordingId: 'wa:m:lid1',
        isPtt: true,
        isForwarded: false,
        preExtracted: { embedding: dad1, duration_sec: 12, rms_db: -18 },
      }).trained,
      'Numeric LID sender must NOT create a voiceprint bank'
    )
    assert(
      !trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:m:short',
        isPtt: true,
        isForwarded: false,
        preExtracted: { embedding: dad1, duration_sec: 2.1, rms_db: -18 },
      }).trained,
      'Too-short clip (< 3.5s) must be skipped'
    )
    assert(
      !trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:m:quiet',
        isPtt: true,
        isForwarded: false,
        preExtracted: { embedding: dad1, duration_sec: 9.0, rms_db: -50 },
      }).trained,
      'Near-silent clip (< -42 dB) must be skipped'
    )

    // Train Owner, Lina, and Dad from verified PTT WhatsApp voice notes
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: OWNER_SPEAKER_NAME,
        recordingId: 'wa:uae:a1',
        condition: 'english',
        isPtt: true,
        preExtracted: { embedding: owner1, duration_sec: 11, rms_db: -19 },
      }).trained,
      'Owner sample 1 should train'
    )
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: OWNER_SPEAKER_NAME,
        recordingId: 'wa:uae:a2',
        condition: 'darija_mixed',
        isPtt: true,
        preExtracted: { embedding: owner2, duration_sec: 14, rms_db: -20 },
      }).trained,
      'Owner sample 2 (Darija) should train'
    )
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Lina',
        recordingId: 'wa:uae:s1',
        condition: 'darija_mixed',
        isPtt: true,
        preExtracted: { embedding: lina1, duration_sec: 10, rms_db: -18 },
      }).trained,
      'Lina sample 1 should train'
    )
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Lina',
        recordingId: 'wa:uae:s2',
        condition: 'english',
        isPtt: true,
        preExtracted: { embedding: lina2, duration_sec: 8, rms_db: -21 },
      }).trained,
      'Lina sample 2 should train'
    )
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:morocco:d1',
        condition: 'darija_mixed',
        isPtt: true,
        preExtracted: { embedding: dad1, duration_sec: 15, rms_db: -20 },
      }).trained,
      'Dad sample 1 should train'
    )
    assert(
      trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
        speakerName: 'Dad',
        recordingId: 'wa:morocco:d2',
        condition: 'darija_mixed',
        isPtt: true,
        preExtracted: { embedding: dad2, duration_sec: 12, rms_db: -22 },
      }).trained,
      'Dad sample 2 should train'
    )

    // Duplicate recording & near-identical clone & borrowed-phone outlier must ALL be blocked
    const dupRes = trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
      speakerName: 'Dad',
      recordingId: 'wa:morocco:d2',
      isPtt: true,
      preExtracted: { embedding: dad2, duration_sec: 12, rms_db: -22 },
    })
    assert(!dupRes.trained && dupRes.reason === 'skipped_already_trained_recording', 'Duplicate recording must be skipped')

    const cloneRes = trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
      speakerName: 'Dad',
      recordingId: 'wa:morocco:d3_clone',
      isPtt: true,
      preExtracted: { embedding: makeVec(0.042, 0.102, 0.858, 0.081, 0.478, 0.01), duration_sec: 10, rms_db: -20 },
    })
    assert(!cloneRes.trained && cloneRes.reason.startsWith('skipped_redundant_clone'), `Expected clone skip, got ${cloneRes.reason}`)

    const outlierRes = trainVoiceprintFromTrustedSingleSpeakerAudio(vpDb, {
      speakerName: 'Dad',
      recordingId: 'wa:morocco:d4_someone_else',
      isPtt: true,
      preExtracted: { embedding: stranger, duration_sec: 12, rms_db: -19 },
    })
    assert(!outlierRes.trained && outlierRes.reason.startsWith('skipped_outlier_mismatch'), `Expected outlier block, got ${outlierRes.reason}`)

    // Multi-speaker HeyPocket conversation: Lina + Owner + Stranger -> resolves BOTH cleanly!
    const multi = resolveSpeakersFromClusterEmbeddings(
      [
        { speaker: 'speaker_A_ep_99', embedding: makeVec(0.12, 0.93, 0.19, 0.06), duration_sec: 9, rms_db: -20 },
        { speaker: 'speaker_B_ep_99', embedding: makeVec(0.91, 0.34, 0.05, 0.03), duration_sec: 11, rms_db: -18 },
        { speaker: 'speaker_C_ep_99', embedding: stranger, duration_sec: 8, rms_db: -22 },
      ],
      [
        { speaker_name: OWNER_SPEAKER_NAME, positives: [owner1, owner2] },
        { speaker_name: 'Lina', positives: [lina1, lina2] },
        { speaker_name: 'Dad', positives: [dad1, dad2] },
      ]
    )
    assert(multi.speakerMap['speaker_A_ep_99'] === 'Lina', `Expected speaker_A_ep_99 -> Lina, got ${multi.speakerMap['speaker_A_ep_99']}`)
    assert(multi.speakerMap['speaker_B_ep_99'] === OWNER_SPEAKER_NAME, `Expected speaker_B_ep_99 -> ${OWNER_SPEAKER_NAME}, got ${multi.speakerMap['speaker_B_ep_99']}`)
    assert(multi.speakerMap['speaker_C_ep_99'] === undefined, 'Unenrolled stranger must remain anonymous')
    assert(multi.ownerSpeaker === 'speaker_B_ep_99', 'ownerSpeaker must track owner cluster')

    // Ambiguous voice equidistant between Owner and Lina must NOT guess
    const ambig = resolveSpeakersFromClusterEmbeddings(
      [{ speaker: 'speaker_A_ep_100', embedding: makeVec(0.68, 0.72, 0.12, 0.04), duration_sec: 8, rms_db: -19 }],
      [
        { speaker_name: OWNER_SPEAKER_NAME, positives: [owner1, owner2] },
        { speaker_name: 'Lina', positives: [lina1, lina2] },
      ]
    )
    assert(Object.keys(ambig.speakerMap).length === 0, 'Ambiguous voice between two enrolled speakers must not guess')

    const overview = getVoiceprintOverview(vpDb)
    assert(overview.total_speakers === 3, `Expected 3 enrolled speakers, got ${overview.total_speakers}`)
    assert(overview.whatsapp_samples_count === 6, `Expected 6 WhatsApp-trained samples, got ${overview.whatsapp_samples_count}`)
    assert(overview.speakers[0].speaker_name === OWNER_SPEAKER_NAME, 'Owner must appear first in speaker overview')
  })

  console.log(`\nAll ${passed}/${passed} HeyPocket pipeline evals passed.`)
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
