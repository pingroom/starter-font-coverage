import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, cp, symlink, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));
const preload = String.raw`
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
const store = process.env.PROBE_STORE;
const questions = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : [];
const save = () => writeFileSync(store, JSON.stringify(questions));
globalThis.fetch = async (raw, init) => {
  if (process.env.PROBE_OFFLINE === 'yes') throw new Error('Unexpected network operation');
  const url = new URL(raw), path = url.pathname;
  if (url.origin !== 'https://api.pingroom.io') throw new Error('Unexpected mock origin');
  appendFileSync(process.env.PROBE_LOG, JSON.stringify({method:init.method,path}) + '\n');
  const participant = '11111111-1111-4111-8111-111111111111';
  if (init.method === 'GET' && path === '/api/agent/rooms') return Response.json([
    {invite_code:'DEMO12345678',type:'standard',is_public:false,members:[{user_id:participant}]}
  ]);
  if (init.method === 'POST' && path === '/api/agent/rooms/DEMO12345678/questions') {
    const body = JSON.parse(init.body), now = new Date().toISOString();
    const question = {id:'01990000-0000-7000-8000-' + String(questions.length+1).padStart(12,'0'),
      kind:'question',is_handoff:false,prompt:body.prompt,context:body.context,
      options:body.options.map(({value,label})=>({value,label,primary:false,destructive:false})),
      text_input:null,responder_scope:'direct',target_user_id:participant,resolution_policy:'first',
      state:'pending',results:null,answer:null,expires_at:new Date(Date.parse(now)+900000).toISOString(),
      resolved_at:null,correlation_id:body.correlation_id,reply_to:null,data:body.data,created_at:now,
      room_code:'DEMO12345678',room:{code:'DEMO12345678'},asker:{type:'agent',id:'33333333-3333-4333-8333-333333333333'}};
    questions.push(question); save();
    if(process.env.PROBE_LOST === 'yes') throw new Error('Lost response after POST');
    return Response.json(question,{status:201});
  }
  if (init.method === 'GET' && path === '/api/agent/questions') return Response.json({questions});
  const q = questions.find(q=>path === '/api/agent/questions/' + q.id);
  if (init.method === 'GET' && q) {
    const value = process.env.PROBE_ANSWER;
    if (value && q.state === 'pending') {
      q.state='answered';q.resolved_at=new Date().toISOString();
      q.answer={value,label:q.options.find(option=>option.value===value)?.label,text:null,responder:{id:process.env.PROBE_BAD_ATTR==='yes'?'22222222-2222-4222-8222-222222222222':participant},answered_at:q.resolved_at};save();
    }
    if(process.env.PROBE_CANCEL==='yes'){q.state='cancelled';q.resolved_at=new Date().toISOString();q.answer=null;save();}
    return Response.json(q);
  }
  throw new Error('Unexpected mock request');
};
`;

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(),'font-cli-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  await cp(join(source,'src'),join(directory,'src'),{recursive:true});
  await cp(join(source,'package.json'),join(directory,'package.json'));
  await cp(join(source,'config.example.json'),join(directory,'config.json'));
  const input=JSON.parse(await readFile(join(source,'examples/font.json'),'utf8'));
  await writeFile(join(directory,'font.json'),JSON.stringify(input));
  await symlink(join(source,'node_modules'),join(directory,'node_modules'));
  await writeFile(join(directory,'preload.mjs'),preload);
  return directory;
}
function cli(directory,command='run',{answer='',lost=false,offline=false,argument,envOverride={}}={}) {
  const env={...process.env,PINGROOM_TOKEN:'offline-fixture-token',PINGROOM_ROOM:'DEMO12345678',
    PROBE_STORE:join(directory,'questions.json'),PROBE_LOG:join(directory,'requests.jsonl'),
    PROBE_ANSWER:answer,PROBE_LOST:lost?'yes':'no',PROBE_OFFLINE:offline?'yes':'no'};
  Object.assign(env,envOverride);
  for(const key of Object.keys(env))if(env[key]===undefined)delete env[key];
  delete env.NODE_OPTIONS;
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--import',join(directory,'preload.mjs'),join(directory,'src/cli.js'),command,...(argument?[argument]:[])],{cwd:tmpdir(),env,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    child.stdout.on('data',x=>{stdout+=x;});child.stderr.on('data',x=>{stderr+=x;});
    const timer=setTimeout(()=>child.kill('SIGKILL'),8000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,stdout,stderr,json:stdout.trim().startsWith('{')?JSON.parse(stdout):null});});
  });
}
const requests=async directory=>(await readFile(join(directory,'requests.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
const posts=async directory=>(await requests(directory)).filter(c=>c.method==='POST').length;

async function expect(directory,command,options,code,status) {
  const result=await cli(directory,command,options);
  assert.equal(result.code,code,result.stderr||result.stdout);assert.equal(result.json.status,status);return result.json;
}

async function complete(directory, value = 'full', expectedStatus) {
  await expect(directory, 'run', {}, 3, 'pending');
  const status = expectedStatus ?? (value === 'unknown' ? 'unknown' : value === 'basic' ? 'failed' : 'complete');
  return expect(directory, 'run', { answer: value }, status === 'complete' ? 0 : 2, status);
}
test('CLI exports attributed scalar coverage privately and leaves source text unchanged', async t => {
  const directory = await fixture(t), original = await readFile(join(directory, 'font.json'), 'utf8');
  const preview = await cli(directory, 'preview', { offline: true }); assert.equal(preview.code, 0, preview.stderr);
  assert.equal(preview.json.source.auditId, 'ui-fonts-v1'); assert.ok(!preview.json.question.prompt.includes('😀'));
  const result = await complete(directory); assert.equal(result.analysis.stack.id, 'full');
  assert.equal(result.analysis.counts.covered, 3); assert.equal(result.analysis.counts.layoutControls, 1); assert.equal(await posts(directory), 1);
  await expect(directory, 'run', { offline: true }, 0, 'complete');
  const report = await expect(directory, 'report', { offline: true }, 0, 'complete'); assert.deepEqual(JSON.parse(await readFile(join(directory, '.font/report.json'), 'utf8')), report);
  const exported = await expect(directory, 'export', { offline: true, envOverride: { PINGROOM_TOKEN: undefined, PINGROOM_ROOM: undefined } }, 0, 'complete');
  const path = join(directory, '.font/coverage.json'); assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), exported);
  assert.deepEqual(exported.answers, result.answers); assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(await readFile(join(directory, 'font.json'), 'utf8'), original);
});
test('CLI stack order changes the first covering font and glyph', async t => {
  const directory = await fixture(t), result = await complete(directory, 'reverse');
  assert.equal(result.analysis.findings[0].scalars[0].fontId, 'symbols'); assert.equal(result.analysis.findings[0].scalars[0].glyphId, 20);
  assert.equal(result.analysis.fontBytesVerified, false); assert.equal(result.analysis.renderingChecked, false);
});
test('CLI missing mappings return failed exit 2 and export all glyph 0 evidence', async t => {
  const directory = await fixture(t), result = await complete(directory, 'basic');
  assert.equal(result.analysis.assignments, null); assert.equal(result.analysis.counts.missing, 2);
  assert.deepEqual(result.analysis.coverageEvidence[1], { codePoint: 233, candidates: [{ fontId: 'ui', glyphId: 0 }], selected: null });
  await expect(directory, 'run', { offline: true }, 2, 'failed'); await expect(directory, 'status', { offline: true }, 0, 'failed');
  const exported = await expect(directory, 'export', { offline: true }, 2, 'failed'); assert.equal(exported.analysis.assignments, null);
  assert.deepEqual(JSON.parse(await readFile(join(directory, '.font/coverage.json'), 'utf8')), exported); assert.equal(await posts(directory), 1);
});
test('CLI unsupported variation sequences fail without a misleading complete assignment', async t => {
  const directory = await fixture(t), input = JSON.parse(await readFile(join(directory, 'font.json'), 'utf8'));
  input.texts[0].text += '\uFE0F\u200D'; await writeFile(join(directory, 'font.json'), JSON.stringify(input));
  const result = await complete(directory, 'full', 'failed'); assert.equal(result.analysis.counts.unsupported, 2); assert.equal(result.analysis.assignments, null);
  await expect(directory, 'export', { offline: true }, 2, 'failed'); assert.equal(await posts(directory), 1);
});
test('CLI Unknown exits2 and refuses export', async t => {
  const directory = await fixture(t); assert.equal((await cli(directory, 'export', { offline: true })).code, 1);
  const result = await complete(directory, 'unknown'); assert.equal(result.analysis, null);
  assert.equal((await cli(directory, 'export', { offline: true })).code, 1); assert.equal(await posts(directory), 1);
});
test('CLI uncertain creation recovers the original Question without resend', async t => {
  const directory = await fixture(t); await expect(directory, 'run', { lost: true }, 4, 'create_unknown'); await expect(directory, 'run', {}, 4, 'create_unknown');
  const found = await expect(directory, 'find', {}, 4, 'create_unknown'); assert.equal(found.candidates.length, 1);
  await expect(directory, 'recover', { answer: 'full', argument: found.candidates[0].id }, 0, 'complete'); assert.equal(await posts(directory), 1);
});
test('CLI invalid attribution and cancellation withhold coverage without replacement', async t => {
  for (const options of [{ answer: 'full', envOverride: { PROBE_BAD_ATTR: 'yes' } }, { envOverride: { PROBE_CANCEL: 'yes' } }]) {
    const directory = await fixture(t); await expect(directory, 'run', {}, 3, 'pending');
    const result = await expect(directory, 'run', options, 2, 'incomplete'); assert.equal(result.analysis, null);
    await expect(directory, 'run', { offline: true }, 2, 'incomplete'); assert.equal(await posts(directory), 1);
    assert.equal((await cli(directory, 'export', { offline: true })).code, 1);
  }
});
test('CLI partial environment pairs fail before network; complete dotenv connects', async t => {
  const directory = await fixture(t); await writeFile(join(directory, '.env'), 'PINGROOM_TOKEN=dotenv-fixture\nPINGROOM_ROOM=DEMO12345678\n');
  const partial = await cli(directory, 'run', { envOverride: { PINGROOM_TOKEN: 'external-fixture', PINGROOM_ROOM: undefined } }); assert.equal(partial.code, 1); assert.match(partial.stderr, /complete PINGROOM_TOKEN/);
  await assert.rejects(readFile(join(directory, 'requests.jsonl')), { code: 'ENOENT' });
  await expect(directory, 'run', { envOverride: { PINGROOM_TOKEN: undefined, PINGROOM_ROOM: undefined } }, 3, 'pending');
});
test('CLI changed text, font revision or stack order preserves old exports and sends nothing', async t => {
  for (const mutate of [input => { input.texts[0].text += 'A'; }, input => { input.fonts[0].fontSha256 = 'c'.repeat(64); }, input => { input.stacks[1].fontIds.reverse(); }]) {
    const directory = await fixture(t); await complete(directory); await expect(directory, 'export', { offline: true }, 0, 'complete');
    const exported = await readFile(join(directory, '.font/coverage.json'), 'utf8'), before = (await requests(directory)).length;
    const input = JSON.parse(await readFile(join(directory, 'font.json'), 'utf8')); mutate(input); await writeFile(join(directory, 'font.json'), JSON.stringify(input));
    assert.equal((await cli(directory, 'run')).code, 1); assert.equal((await cli(directory, 'export', { offline: true })).code, 1);
    assert.equal((await requests(directory)).length, before); assert.equal(await readFile(join(directory, '.font/coverage.json'), 'utf8'), exported);
  }
});
test('CLI omitted cmap entries, malformed Unicode and arbitrary outputs fail before network', async t => {
  for (const mutate of [input => { input.fonts[0].mappings.pop(); }, input => { input.texts[0].text = '\ud800'; }]) {
    const directory = await fixture(t), input = JSON.parse(await readFile(join(directory, 'font.json'), 'utf8')); mutate(input); await writeFile(join(directory, 'font.json'), JSON.stringify(input));
    assert.equal((await cli(directory, 'run', { offline: true })).code, 1); await assert.rejects(readFile(join(directory, 'requests.jsonl')), { code: 'ENOENT' });
  }
  const directory = await fixture(t); assert.equal((await cli(directory, 'export', { argument: '/etc/passwd', offline: true })).code, 1);
  assert.equal((await cli(directory, 'recover', { argument: '01990000-0000-7000-8000-000000000001\n', offline: true })).code, 1);
});
test('CLI 1024-unit batch exports all positions within the private output bound', async t => {
  const directory = await fixture(t), input = JSON.parse(await readFile(join(directory, 'font.json'), 'utf8'));
  input.texts = Array.from({ length: 32 }, (_, i) => ({ id: `text-${i}`, text: 'A'.repeat(32) }));
  input.fonts.forEach(font => { font.mappings = font.mappings.filter(m => m.codePoint === 65); });
  await writeFile(join(directory, 'font.json'), JSON.stringify(input)); const result = await complete(directory); assert.equal(result.analysis.counts.covered, 1024);
  await expect(directory, 'export', { offline: true }, 0, 'complete'); const path = join(directory, '.font/coverage.json');
  assert.ok((await stat(path)).size < 1024 * 1024); assert.equal((await stat(path)).mode & 0o777, 0o600);
});
