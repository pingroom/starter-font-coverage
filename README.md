# Font coverage with PingRoom

Audit text against exported Unicode cmap mappings after its owner identifies the deployed font stack in PingRoom. Code selects the first font with a nonzero glyph ID for each eligible scalar and reports missing or unsupported characters at their original positions.

Run this audit after exporting text and font mappings, before packaging your build. Results describe the supplied mappings. The starter does not open font files, verify their bytes, shape text, render glyphs or reproduce browser fallback behavior.

## Try it offline

Choose **Use this template**, clone your copy and use Node.js 22 or newer:

```sh
npm ci
npm test
npm run demo
```

The fictional fixture covers a complete stack, missing glyphs, reversed fallback order and Unknown. Tests and demos use pinned `@pingroom/sdk` **0.9.0** with local mock transports. They need no credentials or network after installation and send no live pings. GitHub Actions checks Node 22 and 24. `.npmrc` requests a 14-day minimum dependency age where npm supports it.

## Prepare authoritative mappings

```sh
cp examples/font.json font.json
cp config.example.json config.json
npm run preview
```

Replace the fictional fonts, hashes, text and build references in `font.json`. Use the exact text and font revisions intended for your build. The input contains:

| Field | Contract |
| --- | --- |
| `auditId` | Revision ID, up to 40 characters: lowercase letter first, then lowercase letters, digits, `_` or `-`. |
| `title`, `context` | Trimmed single lines, at most 40 and 80 UTF-16 units. |
| `texts` | 1–32 records with unique `id` and retained `text`. Empty strings are valid. The entire batch is limited to 1024 UTF-16 units and 512 distinct eligible scalars. |
| `fonts` | 1–8 records with `id`, `reference`, `fontSha256`, `numGlyphs`, `subtable` and `mappings`. |
| `stacks` | 1–3 records with `id`, `label`, `reference` and an ordered, nonempty `fontIds` list. |

Text/font IDs use the audit ID alphabet with a 24-character limit. Stack IDs are at most 12 characters, labels 24 and references 40. Font references allow 80 units. IDs and labels must be unique in their own collections; stack labels are compared without case. Unknown and prototype-related IDs are reserved. No font may repeat within a stack. Extra fields, malformed Unicode, numeric strings, fractions and negative zero are rejected. Input files must fit 64 KiB; the assembled Question must fit 500 UTF-16 units.

Use this extraction contract in your existing font pipeline:

1. Retain the source strings unchanged. Enumerate Unicode scalars without normalization. The exported `scalarPositions(text)` helper identifies eligible values; collect their distinct integer `codePoint` values across the batch.
2. For each exact font face, record a build/face revision in `reference`, the SHA-256 of its retained source bytes as 64 lowercase hex digits, and `numGlyphs` from its `maxp` table. For a collection, identify the face index in the reference. These are declarations: this starter does not read the source file to verify them.
3. Select **one** supported Unicode cmap subtable consistently. Prefer the full-repertoire format 12 subtable where present. Do not union mappings from multiple subtables. Record its platform ID, encoding ID and format, and verify its language field is zero upstream.
4. Look up every eligible scalar in that selected subtable. Emit `{ "codePoint": 65, "glyphId": 4 }` for a mapping, or an explicit `glyphId: 0` when absent. If your pipeline returns glyph names, resolve them through the same face's glyph order to integer IDs. Do not infer IDs from names or merge fallback fonts here.
5. Emit every eligible scalar exactly once for **every** declared font, including unused candidate fonts. Omitted, duplicate or unrelated entries fail validation. For format 4, supplementary scalars must have explicit zero entries. Keep the exact extraction and source files available for review.

Supported `subtable` tuples are:

| `platformId` | `encodingId` | `format` |
| --- | --- | --- |
| 0 | 3 | 4 |
| 0 | 4 | 12 |
| 3 | 1 | 4 |
| 3 | 10 | 12 |

`numGlyphs` is 1–65535; each glyph ID is between zero and `numGlyphs - 1`. OpenType uses glyph zero for a missing character. These fields follow the [cmap specification](https://learn.microsoft.com/en-us/typography/opentype/spec/cmap) and [maxp specification](https://learn.microsoft.com/en-us/typography/opentype/spec/maxp). Other subtable formats, including variation sequences and last-resort mappings, are outside this starter's scope. No font parser or extraction dependency is installed.

Only requested text scalars need exporting, so a large font can be audited with a small manifest. A missing entry is an extraction error, not evidence that a font lacks the character. Changing text to introduce a new eligible scalar requires re-exporting all font mappings.

## Connect and identify the stack

Install [PingRoom](https://pingroom.io/i), then:

```sh
npm run connect
npm run inspect
```

Open the pairing link, approve the connection and grant a standard private room containing the owner, with room-list and Question create/read access. Verify the person in the app and copy their exact member UUID into `config.json`. Names alone do not establish identity.

For an existing connection, copy `.env.example` to `.env` and set **both** `PINGROOM_TOKEN` and `PINGROOM_ROOM`. A complete pair overrides saved credentials. Partial or blank shell pairs cannot borrow values from `.env` or the saved connection.

```sh
npm start
# Owner answers in PingRoom; read the original Question:
npm start
npm run status
npm run report
npm run export
```

The owner chooses the documented stack used by the build, or Unknown. Each run sends at most one direct Question or reads the active one once. Questions last 15 minutes; there is no background polling or automatic resend. Unknown, missing, expired, cancelled or invalid answers withhold analysis.

PingRoom receives title/context, audit ID, stack labels/references, owner UUID and aggregate hashes. Text, individual font-file hashes and mappings remain local. Hashes do not make guessable data confidential. Local preview and reports include the full source manifest.

## Read coverage evidence

`status`, `report` and `export` run locally. `report` saves `.font/report.json`. After a verified stack choice, `export` saves `.font/coverage.json` with the source manifest, hashes, attributed answer and `analysis`.

`findings` preserves text order. Each scalar records its numeric code point, `U+` label, zero-based scalar index and half-open UTF-16 offsets. A supplementary scalar occupies two UTF-16 units. CRLF remains two separate layout controls. The source text is never normalized, trimmed or rewritten.

- `covered`: the first selected-stack font with a nonzero declared glyph ID. `fontId` and `glyphId` identify that mapping.
- `missing`: every selected font declares glyph zero. This is a coverage failure.
- `layout_control`: TAB, LF or CR. No glyph lookup or assignment is made.
- `unsupported`: join controls, variation selectors, other default-ignorable scalars, remaining C0/C1 controls, or U+2028/U+2029. These require processing beyond this audit.

Classification uses explicit [Unicode 17 variation-selector/join-control data](https://www.unicode.org/Public/17.0.0/ucd/PropList.txt) and [default-ignorable ranges](https://www.unicode.org/Public/17.0.0/ucd/DerivedCoreProperties.txt), including supplementary variation selectors. It does not depend on the host's Unicode property version. Ordinary combining marks are eligible scalar lookups; their presence does not establish correct mark placement, grapheme coverage or shaping.

`coverageEvidence` retains every selected font's glyph ID, including zeros, for each distinct eligible scalar. `fontEvidence` retains revision, subtable and mapping-hash evidence. If any scalar is missing or unsupported, top-level `status` is `failed` and `assignments` is `null`; all findings remain available for diagnostic export. Otherwise, assignments contain the covered scalar mappings, excluding layout controls. Even a complete result makes no rendering or browser font-selection claim.

Run/export exits: `0` complete scalar audit; `1` invalid setup/evidence or refused export; `2` Unknown/incomplete/failed result; `3` ready/pending/interrupted; `4` uncertain creation. Failed audits export diagnostics with exit `2`. Status/report exit `0` when readable even for incomplete or failed states; inspect the JSON.

## Adapt and resume

`auditCoverage(input, stackId)` and `fontPlan(input, choice)` in `src/model.js` are pure entry points. `classifyScalar(codePoint)` and `scalarPositions(text)` support extraction adapters. Pure calls bypass the human workflow; CLI export requires the verified answer. Keep deterministic rules in application code and version `POLICY` when semantics change.

Font definitions, mapping arrays and stack definitions canonicalize by ID/code point. Text order and the order of fonts within each stack remain meaningful. Changes to text, mappings, references, owner, room or credentials invalidate saved state. Font-file changes are undetected unless their declared revision/hash changes.

Keep `font.json`, config, credentials, `.font/` and `.pingroom/` private on persistent storage. Git ignores them. Writes use local locks, atomic replacement, private permissions and a 1 MiB output bound. Refused exports preserve older files; consume output only after a successful export for the expected source and policy hashes.

A lost creation response leaves `create_unknown` without another send:

```sh
npm run status
npm run find-id
npm run recover -- EXACT-QUESTION-UUID
```

Recover only the original Question. An empty bounded search does not prove creation failed. Resolve or revoke uncertain/expired pairing in Connected Agents before archiving its pending record. Remove a stale lock only after confirming its process stopped. Run commands serially, retain the original inputs while resolving uncertainty and restore corrupt state from a valid backup. Evidence is historical and is not tamper-proof.

Tests cover Unicode boundaries, original offsets, explicit zero mappings, stack ordering, independent seeded comparisons, extraction errors, unsupported text, maximum output size, recovery, pairing and CLI subprocesses. Live phone delivery is not tested. [MIT license](LICENSE).
