import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { teacherOption, teachingCommand, checkTeacherFile, checkTeacherOrder } from '../src/teacher-model';

const digest = '3'.repeat(64);
const revision = 'b'.repeat(40);
const base = ['hybrid','--ou-transfer','--ou-policy','actor','--value','base','--stratified',
  '--reply-weight','0.72','--ou-guided','--ou-beliefs'];
const schedule = ['--nodes','6144','--worlds','8','--threads','1'];

test('a cut or excluded game cannot mask a fallback or partial teacher decision', () => {
  const choice={search:true,fallback:false,simulations:6144,worlds:8,probability:.5};
  const settings={nodes:6144,worlds:8};
  checkTeacherOrder(choice,settings);
  checkTeacherOrder({search:false,fallback:false},settings);
  for (const change of [{worlds:4},{simulations:6143},{probability:NaN},{probability:1.1},
    {search:false},{fallback:true}]) {
    assert.throws(()=>checkTeacherOrder({...choice,...change},settings));
  }
  assert.throws(()=>checkTeacherOrder({search:false,fallback:true},settings));
});

test('teacher cannot alter the actor or pass command options as a value path', () => {
  assert.equal(teacherOption([]),undefined);
  assert.deepEqual(teachingCommand(base,6144,8),[...base,...schedule]);
  const opt=teacherOption(['--teacher-value','--ou-policy',digest]);
  assert(opt);
  const edited=teachingCommand(base,6144,8,opt);
  assert.deepEqual(edited,[...base.slice(0,4),'--ou-value',resolve('--ou-policy'),...base.slice(6),...schedule]);
  assert.deepEqual(teachingCommand(base,6144,8),[...base,...schedule]);
  for (const i of [1,2,4,6,7,8,9,10]) {
    const changed=[...base];
    changed[i]='different';
    assert.throws(()=>teachingCommand(changed,6144,8,opt));
  }
  for (const args of [
    ['--other','candidate',digest],['--teacher-value','candidate'],['--teacher-value','candidate',digest,'x'],
    ['--teacher-value','',digest],['--teacher-value','candidate',digest.slice(1)],
    ['--teacher-value','x\0z',digest],['--teacher-value','candidate','Z'.repeat(64)],
  ]) assert.throws(()=>teacherOption(args));
});

test('teacher binds the exact reviewed bytes, architecture, format and generation', t => {
  const dir=mkdtempSync(join(tmpdir(),'ou-teacher-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'private-value');
  const meta={format:'gen9ou',architecture:'value-v2',revision,source:'local-guided-teacher',
    teacher:digest,fit:'4'.repeat(64),parent:'5'.repeat(64)};
  function bind(change:Record<string,unknown>,extra=0) {
    const header=Buffer.from(JSON.stringify({__metadata__:{...meta,...change}}));
    const prefix=Buffer.alloc(8);
    prefix.writeBigUInt64LE(BigInt(header.length+extra));
    const bytes=Buffer.concat([prefix,header,Buffer.alloc(4)]);
    writeFileSync(path,bytes);
    const sha256=createHash('sha256').update(bytes).digest('hex');
    return {path,sha256};
  }
  const good=bind({});
  assert.deepEqual(checkTeacherFile(good,revision),
    {sha256:good.sha256,training:digest,fit:meta.fit,parent:meta.parent});
  assert.throws(()=>checkTeacherFile(good,'c'.repeat(40)));
  for(const data of [{format:'gen9randombattle'},{architecture:'value-v1'},{revision:'v'},
    {source:'other'},{teacher:null},{fit:'0'},{parent:undefined}]) {
    const wrong=bind(data);
    assert.throws(()=>checkTeacherFile(wrong,revision));
    assert.throws(()=>checkTeacherFile(good,revision),/digest/);
  }
  assert.throws(()=>checkTeacherFile(bind({},20),revision),/metadata/);
  assert.throws(()=>checkTeacherFile({...good,path:dir},revision));
});
