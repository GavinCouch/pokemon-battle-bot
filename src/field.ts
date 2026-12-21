// A local, evaluation-only team source. No matchup wraps around or falls
// back to a generated team. Never pass these indices or labels to a player.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { REVISION } from './data';

export const STYLES = ['balance','offense','stall','weather','terrain'] as const;
export type Style = typeof STYLES[number];
export type Buckets = Record<Style,string[]>;
export const FIRST_SEED = 96_000_000;
export const FIRST_TEAM = 2_100_000_000;
export const BLOCKS = 8;
export const PAIRS = 1000;
export const TEAMS = BLOCKS * PAIRS * 2;
export const SHA256 = '9403f7f1cc1ff3293f319533b14fee8126dab539d3db1bbb7b8279cc153ae55c';
export const hash = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');

export function fieldFixture(seed: number): [number,number] {
  assert(Number.isSafeInteger(seed) && seed >= FIRST_SEED && seed < FIRST_SEED + TEAMS/2,
    'Choose a fresh seed in the reserved field range');
  const slot = FIRST_TEAM + (seed - FIRST_SEED)*2;
  return [slot,slot+1];
}

// Include as many different styles as the smaller groups allow. Limit
// each to its fair share until another group runs out, then redistribute.
export function portions(counts: readonly number[], size: number) {
  assert(size > 0 && Number.isSafeInteger(size));
  assert(counts.length && counts.every(n=>Number.isSafeInteger(n) && n>=0));
  assert(counts.reduce((a,b)=>a+b,0)>=size,'Insufficient unique rosters');
  const target = counts.map(()=>0);
  let assigned = 0;
  while (assigned < size) {
    for (let i=0;i<counts.length && assigned<size;i++) {
      if (target[i] < counts[i]) {
        target[i]++;
        assigned++;
      }
    }
  }
  return target;
}

export function allocate(groups: Buckets, blocks = BLOCKS, pairs = PAIRS) {
  assert(Number.isSafeInteger(blocks) && blocks>0 && blocks<=BLOCKS);
  assert(Number.isSafeInteger(pairs) && pairs>0 && pairs<=PAIRS);
  const quotas = portions(STYLES.map(k=>Math.floor(groups[k].length/blocks)),pairs*2);
  const teams: {style:Style; text:string}[] = [];
  const seen = new Set<string>();
  for (let b=0;b<blocks;b++) {
    const block = STYLES.flatMap((style,i)=>groups[style]
      .slice(b*quotas[i],(b+1)*quotas[i])
      .map(text=>{
        assert(typeof text==='string' && text.length>0 && !seen.has(text),'Duplicate or empty team');
        seen.add(text);
        return {style,text,key:hash('field-v1/'+b+'/'+text)};
      }));
    assert.equal(block.length,pairs*2);
    block.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    for (const {style,text} of block) teams.push({style,text});
  }
  return {format:'gen9ou',revision:REVISION,blocks,pairs,
    quotas:Object.fromEntries(STYLES.map((key,i)=>[key,quotas[i]])),teams};
}

export function loadField(data: Buffer) {
  const bytes = gunzipSync(data,{maxOutputLength:64*1024*1024});
  assert.equal(hash(bytes),SHA256,'Field teams do not match the registered split');
  const parsed: ReturnType<typeof allocate> = JSON.parse(bytes.toString('utf8'));
  assert.equal(parsed.format,'gen9ou');
  assert.equal(parsed.revision,REVISION);
  assert.equal(parsed.blocks,BLOCKS);
  assert.equal(parsed.pairs,PAIRS);
  assert.equal(parsed.teams.length,TEAMS);
  return parsed;
}

let pool: ReturnType<typeof allocate> | undefined;
export function fieldTeam(slot: number) {
  assert(Number.isSafeInteger(slot) && slot>=FIRST_TEAM && slot<FIRST_TEAM+TEAMS);
  pool ??= loadField(readFileSync(join(__dirname,'../../runs/archetypes/field.json.gz')));
  return pool.teams[slot-FIRST_TEAM];
}
