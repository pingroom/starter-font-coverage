import { createHash } from 'node:crypto';

export const TTL = 900;
export const CLOCK_SKEW_MS = 60000;
export const TOKEN = /^[^\s\x00-\x1f\x7f]{1,8192}(?![\s\S])/;
export const ROOM = /^[A-Z0-9]{12}$(?![\s\S])/;
export const isId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/.test(value);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) => {
  if (!record(value)) return false;
  const actual = Object.keys(value).sort(), wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
};
const word = (value) => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$(?![\s\S])/.test(value);
const line = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value.isWellFormed()
  && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && value.trim() === value;
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : record(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
export const hash = (value) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

export function iso(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$(?![\s\S])/.test(raw)) throw new Error('Expected a UTC timestamp.');
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== raw.slice(0, 19)) throw new Error('Invalid UTC timestamp.');
  return new Date(time).toISOString();
}



export const LIMITS = Object.freeze({ texts: 32, textUnits: 1024, totalUnits: 1024, distinctScalars: 512, fonts: 8, stacks: 3, inputBytes: 65536 });
const ranges = rows => Object.freeze(rows.map(row => Object.freeze(row)));
export const VARIATION_SELECTORS = ranges([[0x180B, 0x180D], [0x180F, 0x180F], [0xFE00, 0xFE0F], [0xE0100, 0xE01EF]]);
export const DEFAULT_IGNORABLE = ranges([[0xAD, 0xAD], [0x34F, 0x34F], [0x61C, 0x61C], [0x115F, 0x1160], [0x17B4, 0x17B5],
  [0x180B, 0x180F], [0x200B, 0x200F], [0x202A, 0x202E], [0x2060, 0x206F], [0x3164, 0x3164], [0xFE00, 0xFE0F],
  [0xFEFF, 0xFEFF], [0xFFA0, 0xFFA0], [0xFFF0, 0xFFF8], [0x1BCA0, 0x1BCA3], [0x1D173, 0x1D17A], [0xE0000, 0xE0FFF]]);
export const POLICY = Object.freeze({ name: 'declared-cmap-coverage-v1', bounds: LIMITS, unicode: '17.0.0',
  variationSelectors: VARIATION_SELECTORS, defaultIgnorable: DEFAULT_IGNORABLE,
  classification: 'TAB/LF/CR are layout controls; other C0/C1, line/paragraph separators, join controls, variation selectors and default-ignorable scalars are unsupported',
  extraction: 'one declared Unicode cmap format 4 or format 12 per font; exactly one entry per eligible text scalar including glyph 0 for missing; no subtable union',
  selection: 'first font in selected stack with nonzero declared glyph ID; all zero declarations retained in coverage evidence',
  positions: 'zero-based Unicode scalar index and half-open UTF16 code-unit offsets in unchanged source text',
  failure: 'missing or unsupported scalars withhold complete assignments; all scalar diagnostics remain exportable',
  excluded: 'normalization, grapheme segmentation, shaping, ligatures, variation sequences, rendering, browser font selection and font-byte verification' });
export const POLICY_HASH = hash(POLICY);
const dense = value => Array.isArray(value) && Array.from({ length: value.length }, (_, i) => Object.hasOwn(value, i)).every(Boolean);
const integer = (value, min, max) => Number.isSafeInteger(value) && !Object.is(value, -0) && value >= min && value <= max;
const scalar = cp => integer(cp, 0, 0x10FFFF) && !(cp >= 0xD800 && cp <= 0xDFFF);
const reserved = ['unknown', 'constructor', 'prototype', '__proto__'];
const identifier = (value, max) => word(value) && value.length <= max && !reserved.includes(value);
const ascii = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const inRanges = (cp, list) => list.some(([start, end]) => cp >= start && cp <= end);
export function classifyScalar(codePoint) {
  if (!scalar(codePoint)) throw new Error('Expected an integer Unicode scalar value.');
  if (codePoint === 9 || codePoint === 10 || codePoint === 13) return 'layout_control';
  if (codePoint <= 31 || codePoint >= 127 && codePoint <= 159) return 'unsupported_control';
  if (codePoint === 0x2028 || codePoint === 0x2029) return 'unsupported_separator';
  if (codePoint === 0x200C || codePoint === 0x200D) return 'unsupported_joiner';
  if (inRanges(codePoint, VARIATION_SELECTORS)) return 'unsupported_variation_selector';
  if (inRanges(codePoint, DEFAULT_IGNORABLE)) return 'unsupported_default_ignorable';
  return 'eligible';
}
export function scalarPositions(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || text.length > LIMITS.textUnits) throw new Error('Text must be well-formed Unicode within 1024 UTF-16 units.');
  const positions = []; let utf16Start = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0), utf16End = utf16Start + character.length;
    positions.push({ scalarIndex: positions.length, utf16Start, utf16End, codePoint, code: `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`, classification: classifyScalar(codePoint) });
    utf16Start = utf16End;
  }
  return positions;
}
const promptFor = input => `${input.title}\n${input.context}\nWhich documented font stack applies to ${input.auditId}?\n${input.stacks.map(s => `${s.label}: ${s.reference}`).join('\n')}\nUnknown if unverified. Text and cmap stay local. Snapshot ${hash(input).slice(0, 12)}.`;
function validSubtable(s) {
  return keys(s, ['platformId', 'encodingId', 'format']) && [s.platformId, s.encodingId, s.format].every(n => integer(n, 0, 65535))
    && (s.platformId === 0 && (s.encodingId === 3 && s.format === 4 || s.encodingId === 4 && s.format === 12)
      || s.platformId === 3 && (s.encodingId === 1 && s.format === 4 || s.encodingId === 10 && s.format === 12));
}
export function validateInput(input) {
  if (!keys(input, ['auditId', 'title', 'context', 'texts', 'fonts', 'stacks']) || !identifier(input.auditId, 40)
    || !line(input.title, 40) || !line(input.context, 80) || !dense(input.texts) || input.texts.length < 1 || input.texts.length > LIMITS.texts
    || !dense(input.fonts) || input.fonts.length < 1 || input.fonts.length > LIMITS.fonts
    || !dense(input.stacks) || input.stacks.length < 1 || input.stacks.length > LIMITS.stacks) throw new Error('Supply audit metadata, one to 32 texts, one to 8 fonts and one to 3 documented stacks.');
  const textIds = new Set(), eligible = new Set(); let units = 0;
  const texts = input.texts.map(text => {
    if (!keys(text, ['id', 'text']) || !identifier(text.id, 24) || textIds.has(text.id)) throw new Error('Texts require unique IDs and exact retained strings.');
    const positions = scalarPositions(text.text); units += text.text.length; textIds.add(text.id);
    positions.filter(p => p.classification === 'eligible').forEach(p => eligible.add(p.codePoint));
    return { ...text };
  });
  if (units > LIMITS.totalUnits || eligible.size > LIMITS.distinctScalars) throw new Error('Text batch exceeds 1024 UTF-16 units or 512 distinct eligible scalars.');
  const fontIds = new Set();
  const fonts = input.fonts.map(font => {
    if (!keys(font, ['id', 'reference', 'fontSha256', 'numGlyphs', 'subtable', 'mappings']) || !identifier(font.id, 24) || fontIds.has(font.id)
      || !line(font.reference, 80) || typeof font.fontSha256 !== 'string' || !/^[0-9a-f]{64}$(?![\s\S])/.test(font.fontSha256)
      || !integer(font.numGlyphs, 1, 65535) || !validSubtable(font.subtable) || !dense(font.mappings) || font.mappings.length !== eligible.size) throw new Error('Fonts need unique IDs, immutable revision evidence, glyph count, supported subtable and every eligible scalar mapping.');
    const mapped = new Set();
    const mappings = font.mappings.map(mapping => {
      if (!keys(mapping, ['codePoint', 'glyphId']) || !scalar(mapping.codePoint) || !eligible.has(mapping.codePoint) || mapped.has(mapping.codePoint)
        || !integer(mapping.glyphId, 0, font.numGlyphs - 1)
        || font.subtable.format === 4 && mapping.codePoint > 0xFFFF && mapping.glyphId !== 0) throw new Error('Map each eligible scalar once; glyph 0 is missing, other glyphs must be in range and format 4 cannot cover supplementary scalars.');
      mapped.add(mapping.codePoint); return { ...mapping };
    }).sort((a, b) => a.codePoint - b.codePoint);
    fontIds.add(font.id); return { id: font.id, reference: font.reference, fontSha256: font.fontSha256, numGlyphs: font.numGlyphs, subtable: { ...font.subtable }, mappings };
  }).sort((a, b) => ascii(a.id, b.id));
  const stackIds = new Set(), labels = new Set();
  const stacks = input.stacks.map(stack => {
    if (!keys(stack, ['id', 'label', 'reference', 'fontIds']) || !identifier(stack.id, 12) || stackIds.has(stack.id)
      || !line(stack.label, 24) || stack.label.toLowerCase() === 'unknown' || labels.has(stack.label.toLowerCase()) || !line(stack.reference, 40)
      || !dense(stack.fontIds) || stack.fontIds.length < 1 || stack.fontIds.length > LIMITS.fonts
      || stack.fontIds.some(id => typeof id !== 'string' || !fontIds.has(id)) || new Set(stack.fontIds).size !== stack.fontIds.length) throw new Error('Stacks need distinct IDs/labels, a documented reference and a nonempty ordered list of known, unrepeated fonts.');
    stackIds.add(stack.id); labels.add(stack.label.toLowerCase()); return { ...stack, fontIds: [...stack.fontIds] };
  }).sort((a, b) => ascii(a.id, b.id));
  const result = { auditId: input.auditId, title: input.title, context: input.context, texts, fonts, stacks };
  if (Buffer.byteLength(JSON.stringify(result)) > LIMITS.inputBytes) throw new Error('Font input exceeds 64 KiB.');
  if (promptFor(result).length > 500) throw new Error('Font Question exceeds 500 UTF-16 units; shorten metadata or references.');
  return result;
}
export function validateConfig(config) {
  if (!keys(config, ['participant']) || !keys(config.participant, ['id', 'label']) || !isId(config.participant.id) || !line(config.participant.label, 60)) throw new Error('Config requires an exact font owner UUID and label.');
  return structuredClone(config);
}
export const itemsFor = input => { validateInput(input); return [{ id: 'stack' }]; };
export function requestFor(rawInput, config, itemId, attemptId) {
  const input = validateInput(rawInput); validateConfig(config);
  if (itemId !== 'stack' || !isId(attemptId)) throw new Error('Invalid stack selection or attempt.');
  const key = `font-${attemptId}`;
  return { prompt: promptFor(input), context: `To ${config.participant.id}`,
    options: [...input.stacks.map(stack => ({ value: stack.id, label: stack.label, style: 'default' })), { value: 'unknown', label: 'Unknown', style: 'default' }],
    responder_scope: 'direct', target_user_id: config.participant.id, ttl: TTL, correlation_id: key,
    data: { input_hash: hash(input), texts_hash: hash(input.texts), fonts_hash: hash(input.fonts), stacks_hash: hash(input.stacks), policy_hash: POLICY_HASH, item_id: itemId, attempt_id: attemptId }, idempotencyKey: key };
}
export function previewInput(rawInput, config) {
  const input = validateInput(rawInput), request = requestFor(input, config, 'stack', '01990000-0000-7000-8000-000000000001');
  const { correlation_id, idempotencyKey, data, ...question } = request;
  return { source: input, sourceHash: hash(input), policy: POLICY, policyHash: POLICY_HASH, question,
    note: 'Review text, font revisions and selected cmap extraction locally. Only metadata, stack references and hashes are sent.' };
}
export function auditCoverage(rawInput, stackId) {
  const input = validateInput(rawInput), stack = input.stacks.find(s => s.id === stackId);
  if (!stack) throw new Error('Choose a documented font stack before coverage analysis.');
  const fonts = stack.fontIds.map(id => input.fonts.find(font => font.id === id));
  const maps = fonts.map(font => new Map(font.mappings.map(m => [m.codePoint, m.glyphId])));
  const counts = { texts: input.texts.length, scalars: 0, eligible: 0, covered: 0, missing: 0, layoutControls: 0, unsupported: 0 };
  const coverageEvidence = [...new Set(input.texts.flatMap(text => scalarPositions(text.text).filter(p => p.classification === 'eligible').map(p => p.codePoint)))].sort((a, b) => a - b).map(codePoint => {
    const candidates = fonts.map((font, i) => ({ fontId: font.id, glyphId: maps[i].get(codePoint) }));
    const selected = candidates.find(candidate => candidate.glyphId !== 0);
    return { codePoint, candidates, selected: selected ? { ...selected } : null };
  });
  const evidenceByScalar = new Map(coverageEvidence.map(row => [row.codePoint, row]));
  const findings = input.texts.map(text => ({ id: text.id, scalars: scalarPositions(text.text).map(position => {
    counts.scalars++;
    if (position.classification === 'layout_control') { counts.layoutControls++; return { ...position, status: 'layout_control', fontId: null, glyphId: null }; }
    if (position.classification !== 'eligible') { counts.unsupported++; return { ...position, status: 'unsupported', fontId: null, glyphId: null }; }
    counts.eligible++; const selected = evidenceByScalar.get(position.codePoint).selected;
    if (!selected) { counts.missing++; return { ...position, status: 'missing', fontId: null, glyphId: null }; }
    counts.covered++; return { ...position, status: 'covered', ...selected };
  }) }));
  const failed = counts.missing > 0 || counts.unsupported > 0;
  const assignments = failed ? null : findings.map(text => ({ id: text.id, scalars: text.scalars.filter(p => p.status === 'covered').map(({ classification, status, ...assignment }) => assignment) }));
  return { status: failed ? 'failed' : 'covered', stack, counts, findings, coverageEvidence, assignments,
    fontEvidence: fonts.map(({ mappings, ...font }) => ({ ...font, mappingsHash: hash(mappings) })),
    sourceHash: hash(input), textsHash: hash(input.texts), fontsHash: hash(input.fonts), policyHash: POLICY_HASH,
    scope: 'declared_scalar_cmap_only', fontBytesVerified: false, shapingChecked: false, renderingChecked: false, textChanged: false };
}
export function fontPlan(rawInput, choice) {
  const input = validateInput(rawInput);
  if (choice !== null && choice !== 'unknown' && !input.stacks.some(stack => stack.id === choice)) throw new Error('Supply a documented stack, Unknown or a missing choice.');
  if (choice === null || choice === 'unknown') return { status: choice === null ? 'incomplete' : 'unknown', analysis: null };
  const analysis = auditCoverage(input, choice);
  return { status: analysis.status === 'failed' ? 'failed' : 'complete', analysis };
}

export function validateState(state, rawInput) {
  const input = validateInput(rawInput);
  if (!keys(state, ['version', 'inputHash', 'config', 'room', 'credentialHash', 'startedAt', 'attempts']) || state.version !== 1
    || state.inputHash !== hash(input) || typeof state.room !== 'string' || !ROOM.test(state.room)
    || typeof state.credentialHash !== 'string' || !/^[0-9a-f]{64}$(?![\s\S])/.test(state.credentialHash)
    || !Array.isArray(state.attempts) || state.attempts.length > itemsFor(input).length || iso(state.startedAt) !== state.startedAt) throw new Error('Invalid state or changed font coverage input. Restore the original input and configuration.');
  validateConfig(state.config);
  const items = itemsFor(input), ids = new Set(), questionIds = new Set(); let previous = state.startedAt, askerId;
  for (const [index, attempt] of state.attempts.entries()) {
    if (!keys(attempt, ['id', 'itemId', 'createdAt', 'request', 'questionId', 'status', 'observation']) || !isId(attempt.id) || ids.has(attempt.id)
      || attempt.itemId !== items[index].id || iso(attempt.createdAt) !== attempt.createdAt || attempt.createdAt < previous
      || hash(attempt.request) !== hash(requestFor(input, state.config, attempt.itemId, attempt.id))
      || !['creating', 'pending', 'answered', 'expired', 'cancelled', 'invalid_answer'].includes(attempt.status)) throw new Error('Invalid saved font stack selection or order.');
    ids.add(attempt.id); previous = attempt.createdAt;
    if (attempt.status === 'creating') {
      if (attempt.questionId !== null || attempt.observation !== null) throw new Error('Invalid uncertain creation state.');
    } else {
      if (!isId(attempt.questionId) || questionIds.has(attempt.questionId)) throw new Error('Invalid or repeated Question ID.');
      questionIds.add(attempt.questionId); validateObservation(attempt.observation, attempt.status, attempt.request);
      if (attempt.observation.checkedAt < attempt.createdAt) throw new Error('Observation predates its saved creation intent.');
      previous = attempt.observation.checkedAt;
      if (Date.parse(attempt.observation.createdAt) < Date.parse(attempt.createdAt) - CLOCK_SKEW_MS) throw new Error('Question predates its saved creation intent.');
      if (askerId !== undefined && attempt.observation.askerId !== askerId) throw new Error('Questions belong to different asking registrations.');
      askerId = attempt.observation.askerId;
    }
    if (['creating', 'pending'].includes(attempt.status) && index !== state.attempts.length - 1) throw new Error('Only the last confirmation may have an active Question.');
  }
  return state;
}




export function report(state, rawInput) {
  const input = validateInput(rawInput); validateState(state, input);
  const attempt = state.attempts[0], answer = attempt?.observation?.answer;
  const answers = [{ itemId: 'stack', status: attempt?.status === 'creating' ? 'create_unknown' : attempt?.status ?? 'unasked',
    choice: answer?.value ?? null, label: answer?.label ?? null, questionId: attempt?.questionId ?? null, attemptId: attempt?.id ?? null,
    responderId: answer?.responderId ?? null, answeredAt: answer?.answeredAt ?? null, askerId: attempt?.observation?.askerId ?? null, observedAt: attempt?.observation?.checkedAt ?? null }];
  const calculation = fontPlan(input, answers[0].choice);
  const status = ['create_unknown', 'pending'].includes(answers[0].status) ? answers[0].status : answers[0].status === 'unasked' ? 'ready' : calculation.status;
  return { version: 1, auditId: input.auditId, sourceHash: hash(input), source: input, policy: POLICY, policyHash: POLICY_HASH,
    participant: state.config.participant, room: state.room, configHash: hash(state.config), answers, ...calculation, status };
}

function validateObservation(observation, status, request) {
  if (!keys(observation, ['createdAt', 'expiresAt', 'checkedAt', 'askerId', 'resolvedAt', 'answer']) || !isId(observation.askerId)) throw new Error('Invalid saved observation.');
  for (const key of ['createdAt', 'expiresAt', 'checkedAt']) if (iso(observation[key]) !== observation[key]) throw new Error('Invalid saved timestamp.');
  const duration = Date.parse(observation.expiresAt) - Date.parse(observation.createdAt);
  if (duration < TTL * 1000 - 1000 || duration > TTL * 1000 + 1000) throw new Error('Question lifetime differs from the saved request.');
  const latest = Date.parse(observation.checkedAt) + CLOCK_SKEW_MS;
  if (Date.parse(observation.createdAt) > latest) throw new Error('Question creation is implausibly in the future. Check the local clock.');
  if (status === 'pending') {
    if (observation.resolvedAt !== null) throw new Error('Pending Question has a resolution timestamp.');
  } else if (iso(observation.resolvedAt) !== observation.resolvedAt || observation.resolvedAt < observation.createdAt
    || Date.parse(observation.resolvedAt) > latest
    || (status === 'expired' ? observation.resolvedAt < observation.expiresAt : observation.resolvedAt > observation.expiresAt)) throw new Error('Invalid Question resolution time.');
  if (status === 'answered') {
    const answer = observation.answer;
    if (!keys(answer, ['value', 'label', 'responderId', 'answeredAt']) || answer.responderId !== request.target_user_id
      || !request.options.some((option) => option.value === answer.value && option.label === answer.label)
      || iso(answer.answeredAt) !== answer.answeredAt || answer.answeredAt !== observation.resolvedAt
      || answer.answeredAt < observation.createdAt || answer.answeredAt > observation.expiresAt) throw new Error('Invalid saved font stack selection evidence.');
  } else if (observation.answer !== null) throw new Error('Unanswered font stack selections must not contain font stack selection evidence.');
}

export function observeQuestion(q, request, questionId, room, checkedAt) {
  if (!isId(questionId) || q?.id !== questionId || q.kind !== 'question' || (q.is_handoff !== undefined && q.is_handoff !== false)
    || q.asker?.type !== 'agent' || !isId(q.asker?.id) || q.prompt !== request.prompt || q.context !== request.context
    || q.responder_scope !== 'direct' || q.target_user_id !== request.target_user_id || q.resolution_policy !== 'first'
    || (q.results !== undefined && q.results !== null) || q.text_input !== null || q.correlation_id !== request.correlation_id || q.reply_to !== null || hash(q.data) !== hash(request.data)
    || (q.room_code ?? q.room?.code) !== room || q.room_code !== undefined && q.room_code !== room
    || q.room !== undefined && q.room?.code !== room || !['pending', 'answered', 'expired', 'cancelled'].includes(q.state)
    || !Array.isArray(q.options) || q.options.length !== request.options.length
    || Array.from(q.options).some((option, index) => option?.value !== request.options[index].value || option?.label !== request.options[index].label
      || (option?.primary !== undefined && option.primary !== false) || (option?.destructive !== undefined && option.destructive !== false))) throw new Error('Question does not match the saved configuration, room, or reviewer.');
  const observation = { createdAt: iso(q.created_at), expiresAt: iso(q.expires_at), checkedAt: iso(checkedAt), askerId: q.asker.id,
    resolvedAt: q.resolved_at === null ? null : iso(q.resolved_at), answer: null };
  let status = q.state === 'answered' ? 'invalid_answer' : q.state;
  if (q.state !== 'answered' && q.answer !== null) throw new Error('Unresolved Question includes an unexpected answer.');
  if (q.state === 'answered') {
    const answer = q.answer;
    try {
      if (!answer || answer.text !== null || answer.responder?.id !== request.target_user_id
        || !request.options.some((option) => option.value === answer.value && option.label === answer.label)) throw new Error('Invalid answer.');
      observation.answer = { value: answer.value, label: answer.label, responderId: answer.responder.id, answeredAt: iso(answer.answered_at) };
      validateObservation(observation, 'answered', request); status = 'answered';
    } catch { observation.answer = null; }
  }
  validateObservation(observation, status, request);
  return { status, observation };
}

export function assertParticipantRoom(rooms, room, participantId) {
  if (!Array.isArray(rooms) || rooms.length > 1000) throw new Error('Invalid room inventory.');
  const matches = rooms.filter((item) => item?.invite_code === room), selected = matches[0];
  if (matches.length !== 1 || selected.type !== 'standard' || selected.is_public !== false || !Array.isArray(selected.members)
    || selected.members.length > 1000 || !selected.members.some((member) => member?.user_id === participantId)) throw new Error('Use a granted standard private room containing the named participant.');
}
