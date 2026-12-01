import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateInput, auditCoverage, fontPlan, scalarPositions, classifyScalar, hash, requestFor, previewInput, POLICY_HASH, LIMITS } from '../src/model.js';
import { CONFIG, id } from '../src/mock.js';

const example = JSON.parse(await readFile(new URL('../examples/font.json', import.meta.url), 'utf8'));
const clone = () => structuredClone(example);
function build(texts, mappings, fontIds) {
  const raw = clone(); raw.texts = texts.map((text, i) => ({ id: `text-${i}`, text }));
  raw.fonts = mappings.map((values, i) => ({ id: `font-${i}`, reference: `Fixture font ${i}`, fontSha256: String(i + 1).repeat(64), numGlyphs: 65535,
    subtable: { platformId: 3, encodingId: 10, format: 12 }, mappings: values.map(([codePoint, glyphId]) => ({ codePoint, glyphId })) }));
  raw.stacks = [{ id: 'full', label: 'Declared stack', reference: 'Build manifest', fontIds: fontIds ?? raw.fonts.map(f => f.id) }];
  return raw;
}
test('fallback preserves all zero declarations and selects the first nonzero glyph', () => {
  const result = auditCoverage(example, 'full'); assert.equal(result.status, 'covered');
  assert.deepEqual(result.counts, { texts: 1, scalars: 4, eligible: 3, covered: 3, missing: 0, layoutControls: 1, unsupported: 0 });
  assert.deepEqual(result.coverageEvidence, [
    { codePoint: 65, candidates: [{ fontId: 'ui', glyphId: 4 }, { fontId: 'symbols', glyphId: 20 }], selected: { fontId: 'ui', glyphId: 4 } },
    { codePoint: 233, candidates: [{ fontId: 'ui', glyphId: 0 }, { fontId: 'symbols', glyphId: 8 }], selected: { fontId: 'symbols', glyphId: 8 } },
    { codePoint: 128512, candidates: [{ fontId: 'ui', glyphId: 0 }, { fontId: 'symbols', glyphId: 9 }], selected: { fontId: 'symbols', glyphId: 9 } },
  ]);
  assert.deepEqual(result.assignments[0].scalars.map(p => [p.codePoint, p.fontId, p.glyphId]), [[65, 'ui', 4], [128512, 'symbols', 9], [233, 'symbols', 8]]);
  assert.equal(result.fontEvidence[0].fontSha256, 'a'.repeat(64)); assert.equal(result.shapingChecked, false); assert.equal(result.fontBytesVerified, false);
});
test('first covering font is stack-order dependent even when both fonts cover a scalar', () => {
  const full = auditCoverage(example, 'full'), reverse = auditCoverage(example, 'reverse');
  assert.equal(full.findings[0].scalars[0].glyphId, 4); assert.equal(reverse.findings[0].scalars[0].glyphId, 20);
  assert.deepEqual(reverse.fontEvidence.map(f => f.id), ['symbols', 'ui']);
});
test('missing scalars fail the complete assignment but preserve original positions and partial findings', () => {
  const result = auditCoverage(example, 'basic'); assert.equal(result.status, 'failed'); assert.equal(result.assignments, null);
  assert.deepEqual(result.findings[0].scalars.map(p => [p.scalarIndex, p.utf16Start, p.utf16End, p.status]), [[0, 0, 1, 'covered'], [1, 1, 3, 'missing'], [2, 3, 4, 'missing'], [3, 4, 5, 'layout_control']]);
  assert.equal(fontPlan(example, 'basic').status, 'failed'); assert.equal(result.findings[0].scalars[1].fontId, null);
});
test('TAB LF CR are separate layout controls and never require glyph coverage', () => {
  const raw = build(['\t\r\n'], [[]]); const result = auditCoverage(raw, 'full');
  assert.equal(result.status, 'covered'); assert.equal(result.counts.layoutControls, 3); assert.equal(result.counts.eligible, 0);
  assert.deepEqual(result.assignments, [{ id: 'text-0', scalars: [] }]); assert.deepEqual(result.coverageEvidence, []);
});
test('join controls and all variation-selector ranges are unsupported instead of covered or missing', () => {
  const cases = [[0x200C, 'unsupported_joiner'], [0x200D, 'unsupported_joiner'], [0x180B, 'unsupported_variation_selector'],
    [0x180D, 'unsupported_variation_selector'], [0x180F, 'unsupported_variation_selector'], [0xFE00, 'unsupported_variation_selector'],
    [0xFE0F, 'unsupported_variation_selector'], [0xE0100, 'unsupported_variation_selector'], [0xE01EF, 'unsupported_variation_selector']];
  for (const [cp, expected] of cases) assert.equal(classifyScalar(cp), expected);
  const result = auditCoverage(build([String.fromCodePoint(...cases.map(([cp]) => cp))], [[]]), 'full');
  assert.equal(result.counts.unsupported, cases.length); assert.equal(result.counts.missing, 0); assert.equal(result.assignments, null);
});
test('pinned default-ignorable and control boundaries classify without runtime Unicode tables', () => {
  for (const cp of [0, 8, 11, 12, 14, 31, 127, 128, 159]) assert.equal(classifyScalar(cp), 'unsupported_control');
  for (const cp of [0x2028, 0x2029]) assert.equal(classifyScalar(cp), 'unsupported_separator');
  for (const cp of [0xAD, 0x34F, 0x61C, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x180E, 0x200B, 0x200E, 0x200F, 0x202A, 0x202E, 0x2060, 0x206F,
    0x3164, 0xFEFF, 0xFFA0, 0xFFF0, 0xFFF8, 0x1BCA0, 0x1BCA3, 0x1D173, 0x1D17A, 0xE0000, 0xE007F, 0xE0FFF]) assert.equal(classifyScalar(cp), 'unsupported_default_ignorable');
  for (const cp of [32, 126, 160, 0xAC, 0xAE, 0x34E, 0x350, 0x180A, 0x1810, 0x200A, 0x2010, 0xFE10, 0x1BCA4, 0xE1000, 0x10FFFF]) assert.equal(classifyScalar(cp), 'eligible');
});
test('unsupported sequence members fail even when adjacent scalars have valid glyphs', () => {
  const raw = build(['A\u200D\uFE0F'], [[[65, 1]]]); const result = auditCoverage(raw, 'full');
  assert.equal(result.counts.covered, 1); assert.equal(result.counts.unsupported, 2); assert.equal(result.assignments, null);
  assert.deepEqual(result.coverageEvidence, [{ codePoint: 65, candidates: [{ fontId: 'font-0', glyphId: 1 }], selected: { fontId: 'font-0', glyphId: 1 } }]);
});
test('normalization is never applied: precomposed and decomposed text retain separate scalars', () => {
  const raw = build(['é', 'e\u0301'], [[[233, 1], [101, 2], [769, 0]]]);
  const result = auditCoverage(raw, 'full'); assert.equal(result.counts.covered, 2); assert.equal(result.counts.missing, 1); assert.equal(result.textChanged, false);
  assert.deepEqual(result.findings[1].scalars.map(p => p.codePoint), [101, 769]); assert.equal(result.findings[1].scalars[1].classification, 'eligible');
});
test('empty strings and glyph-count1 fonts produce valid empty evidence', () => {
  const raw = build(['', ''], [[]]); raw.fonts[0].numGlyphs = 1;
  const result = auditCoverage(raw, 'full'); assert.equal(result.status, 'covered'); assert.equal(result.counts.scalars, 0);
  assert.deepEqual(result.assignments, [{ id: 'text-0', scalars: [] }, { id: 'text-1', scalars: [] }]);
});
test('Unicode boundary scalars have exact UTF16 offsets; malformed strings and scalar values fail', () => {
  const cps = [0x20, 0xD7FF, 0xE000, 0xFFFF, 0x10000, 0x10FFFF], positions = scalarPositions(String.fromCodePoint(...cps));
  assert.deepEqual(positions.map(p => [p.codePoint, p.utf16Start, p.utf16End]), [[32, 0, 1], [55295, 1, 2], [57344, 2, 3], [65535, 3, 4], [65536, 4, 6], [1114111, 6, 8]]);
  for (const cp of [-1, -0, 1.5, '65', NaN, 0xD800, 0xDFFF, 0x110000]) assert.throws(() => classifyScalar(cp));
  for (const s of ['\ud800', '\udfff', 'A\ud800B', '\udc00\ud800', 'x'.repeat(1025)]) assert.throws(() => scalarPositions(s));
});
test('format4 requires explicit zero for supplementary scalars and validates permitted subtable identities', () => {
  const raw = build(['A😀'], [[[65, 1], [128512, 0]]]); raw.fonts[0].subtable = { platformId: 0, encodingId: 3, format: 4 };
  assert.equal(auditCoverage(raw, 'full').counts.missing, 1);
  raw.fonts[0].mappings[1].glyphId = 2; assert.throws(() => validateInput(raw));
  for (const subtable of [{ platformId: 3, encodingId: 1, format: 4 }, { platformId: 0, encodingId: 4, format: 12 }, { platformId: 3, encodingId: 10, format: 12 }]) {
    const valid = build(['A'], [[[65, 1]]]); valid.fonts[0].subtable = subtable; assert.equal(auditCoverage(valid, 'full').status, 'covered');
  }
  for (const subtable of [{ platformId: 3, encodingId: 0, format: 4 }, { platformId: 0, encodingId: 5, format: 14 }, { platformId: 0, encodingId: 6, format: 13 }, { platformId: 0, encodingId: 4, format: 10 }]) {
    const invalid = clone(); invalid.fonts[0].subtable = subtable; assert.throws(() => validateInput(invalid));
  }
});
test('every declared font must include every eligible scalar exactly once, even if absent or unused', () => {
  for (const mutate of [x => x.fonts[0].mappings.pop(), x => x.fonts[0].mappings.push(x.fonts[0].mappings[0]),
    x => { x.fonts[0].mappings[0].codePoint = 66; }, x => { x.fonts[0].mappings[0].codePoint = 10; }, x => { x.fonts[0].mappings[0].glyphId = 32; }]) {
    const bad = clone(); mutate(bad); assert.throws(() => validateInput(bad));
  }
  const raw = build(['A'], [[[65, 0]], [[65, 65534]]]); assert.equal(auditCoverage(raw, 'full').findings[0].scalars[0].glyphId, 65534);
  raw.fonts[1].mappings[0].glyphId = 65535; assert.throws(() => validateInput(raw));
});
test('canonical definition ordering preserves identity while source text and stack orders remain semantic', () => {
  const a = clone(), b = clone(); b.fonts.reverse(); b.stacks.reverse(); b.fonts.forEach(font => font.mappings.reverse());
  assert.equal(hash(validateInput(a)), hash(validateInput(b))); assert.deepEqual(auditCoverage(a, 'full'), auditCoverage(b, 'full'));
  assert.deepEqual(requestFor(a, CONFIG, 'stack', id(8)), requestFor(b, CONFIG, 'stack', id(8)));
  const changed = clone(); changed.stacks.find(s => s.id === 'full').fontIds.reverse(); assert.notEqual(hash(validateInput(a)), hash(validateInput(changed)));
});
test('450 seeded text/font manifests match an independent scalar-array and ordered linear lookup oracle', () => {
  let seed = 1907; const next = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const alphabet = [65, 90, 233, 769, 0x4E00, 0x10000, 0x1F600, 0x10FFFF, 9, 10, 13, 0x200D, 0xFE0F];
  for (let iteration = 0; iteration < 450; iteration++) {
    const cps = Array.from({ length: next(60) }, () => alphabet[next(alphabet.length)]), eligible = [...new Set(cps.filter(cp => ![9, 10, 13, 0x200D, 0xFE0F].includes(cp)))];
    const tables = Array.from({ length: 1 + next(5) }, () => eligible.map(cp => [cp, next(4)]));
    const order = tables.map((_, i) => i); if (next(2)) order.reverse();
    const raw = build([String.fromCodePoint(...cps)], tables, order.map(i => `font-${i}`)), result = auditCoverage(raw, 'full');
    let offset = 0, bad = false;
    const expected = cps.map((cp, i) => {
      const position = { scalarIndex: i, utf16Start: offset, utf16End: offset + (cp > 0xFFFF ? 2 : 1) }; offset = position.utf16End;
      let status, fontId = null, glyphId = null;
      if ([9, 10, 13].includes(cp)) status = 'layout_control';
      else if ([0x200D, 0xFE0F].includes(cp)) { status = 'unsupported'; bad = true; }
      else {
        const selected = order.find(index => tables[index].find(([code]) => code === cp)[1] > 0);
        if (selected === undefined) { status = 'missing'; bad = true; }
        else { status = 'covered'; fontId = `font-${selected}`; glyphId = tables[selected].find(([code]) => code === cp)[1]; }
      }
      return { ...position, codePoint: cp, status, fontId, glyphId };
    });
    assert.deepEqual(result.findings[0].scalars.map(({ classification, code, ...p }) => p), expected);
    assert.equal(result.status, bad ? 'failed' : 'covered'); assert.equal(result.assignments === null, bad);
    for (const row of result.coverageEvidence) assert.deepEqual(row.candidates, order.map(index => ({ fontId: `font-${index}`, glyphId: tables[index].find(([cp]) => cp === row.codePoint)[1] })));
  }
});
test('maximal repeated text with 8 long font IDs and 200 distinct scalars remains within output limits', () => {
  const cps = Array.from({ length: 200 }, (_, i) => 0x4E00 + i), raw = build([String.fromCodePoint(...cps, ...cps, ...cps, ...cps, ...cps)], Array.from({ length: 8 }, () => cps.map(cp => [cp, 65534])));
  raw.fonts.forEach((font, i) => { font.id = `font-${i}-abcdefghijklmnopq`; }); raw.stacks[0].fontIds = raw.fonts.map(f => f.id);
  assert.ok(Buffer.byteLength(JSON.stringify(raw)) < LIMITS.inputBytes); const result = auditCoverage(raw, 'full');
  assert.equal(result.counts.covered, 1000); assert.equal(result.coverageEvidence.length, 200);
  assert.ok(Buffer.byteLength(JSON.stringify({ source: validateInput(raw), analysis: result }, null, 2)) < 1024 * 1024);
});
test('strict bounds reject excess text, ambiguous identity, malformed tables and incomplete metadata', () => {
  const cases = [x => { x.extra = 1; }, x => { x.auditId = 'bad\n'; }, x => { x.title = 'bad\ntext'; }, x => { x.context = '\ud800'; },
    x => { x.texts = []; }, x => { x.texts = Array(2); }, x => { x.texts.push(x.texts[0]); }, x => { x.texts[0].text = 'A'.repeat(1025); },
    x => { x.fonts[0].fontSha256 = 'a'.repeat(63); }, x => { x.fonts[0].numGlyphs = 0; }, x => { x.fonts[0].numGlyphs = 65536; },
    x => { x.fonts[0].mappings[0].glyphId = -0; }, x => { x.fonts[0].mappings[0].codePoint = 0xD800; }, x => { x.fonts[0].reference = ''; },
    x => { x.stacks[0].fontIds = []; }, x => { x.stacks[0].fontIds = ['unknown']; }, x => { x.stacks[0].fontIds = ['ui', 'ui']; },
    x => { x.stacks[0].label = 'Unknown'; }, x => { x.stacks[0].reference = ''; }, x => { x.stacks[0].id = '__proto__'; },
  ];
  for (const mutate of cases) { const bad = clone(); mutate(bad); assert.throws(() => validateInput(bad)); }
  const many = Array.from({ length: 513 }, (_, i) => 0x4E00 + i); assert.throws(() => validateInput(build([String.fromCodePoint(...many)], [many.map(cp => [cp, 1])])));
});
test('Question binds local text/font revisions but transmits no strings or cmap entries', () => {
  const request = requestFor(example, CONFIG, 'stack', id(2)); assert.ok(request.prompt.length <= 500);
  assert.equal(request.data.input_hash, hash(validateInput(example))); assert.equal(request.data.policy_hash, POLICY_HASH);
  assert.ok(!JSON.stringify(request).includes('😀')); assert.ok(!JSON.stringify(request).includes('fontSha256'));
  assert.equal(previewInput(example, CONFIG).source.texts[0].text, 'A😀é\n');
  assert.deepEqual(fontPlan(example, null), { status: 'incomplete', analysis: null }); assert.deepEqual(fontPlan(example, 'unknown'), { status: 'unknown', analysis: null });
  assert.throws(() => fontPlan(example, 'other')); assert.throws(() => auditCoverage(example, 'unknown'));
});
