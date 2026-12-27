// Controlled retrospective probe of an existing public failure case.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import forks from '../dist/src/reasoning-forks.js';
const row=readFileSync(new URL('../benchmarks/research/loss-review/loss-focus.jsonl',import.meta.url),'utf8')
  .trimEnd().split('\n').map(line=>JSON.parse(line)).find(x=>x.source.seed===92011606 && x.source.side==='p2');
assert(row);
console.log(JSON.stringify(forks.revisitTera(row,Number(process.argv[2]??64)),null,2));
