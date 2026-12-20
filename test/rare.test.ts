import assert from 'node:assert/strict';
import test from 'node:test';
import { Teams, TeamValidator } from '#showdown';
import { ouTeam, rareFixture, testFixture } from '../src/formats';

test('unusual investments alter exactly three members and preserve all other details', () => {
  const ids = testFixture(94000000,'rare');
  const distinct = new Set([...ids,...testFixture(94000000,'extended'),...testFixture(94000000,'mixed')]);
  assert.equal(distinct.size,6);
  for (const id of ids) {
    const fixture = rareFixture(id);
    assert.equal(ouTeam(id),fixture.packed);
    const before = Teams.unpack(Teams.pack(fixture.source))!;
    const after = Teams.unpack(fixture.packed)!;
    let edits = 0;
    for (const [i,x] of before.entries()) {
      const y = after[i];
      const {evs:a,...props} = x, {evs:b,...details} = y;
      assert.deepEqual(props, details);
      if (JSON.stringify(a) === JSON.stringify(b)) continue;
      assert(Object.values(b!).filter(n=>n>0).length>=4);
      assert.equal(Object.values(b!).reduce((a,b)=>a+b),508);
      edits++;
    }
    assert.equal(edits,3);
    assert.equal(TeamValidator.get('gen9ou').validateTeam(after),null);
  }
  assert.throws(()=>rareFixture(2_000_000_000));
  assert.throws(()=>testFixture(5e8,'rare'));
});
