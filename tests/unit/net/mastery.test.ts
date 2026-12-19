import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore } from '../../../server/accounts';
import { MASTERY_TIERS, masteryCost, masteryGain, masteryInfo, masteryTier } from '../../../src/data/mastery';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function store(): AccountStore {
  const d = mkdtempSync(join(tmpdir(), 'fg-mas-'));
  dirs.push(d);
  return new AccountStore(d, Date.now, () => {});
}

describe('mastery math', () => {
  it('cost grows every level', () => {
    for (let l = 0; l < 200; l++) expect(masteryCost(l + 1)).toBeGreaterThan(masteryCost(l));
  });
  it('info converts xp to level and progress', () => {
    expect(masteryInfo(0)).toMatchObject({ level: 0, into: 0 });
    const c0 = masteryCost(0);
    expect(masteryInfo(c0).level).toBe(1);
    expect(masteryInfo(c0 - 1).level).toBe(0);
    expect(masteryInfo(c0 + 5).into).toBe(5);
    expect(masteryInfo(1e7).level).toBeGreaterThan(100);
  });
  it('gain counts outcome, kills and damage', () => {
    expect(masteryGain({ outcome: 'loss' })).toBe(30);
    expect(masteryGain({ outcome: 'win' })).toBe(50);
    expect(masteryGain({ outcome: 'draw' })).toBe(40);
    expect(masteryGain({ outcome: 'win', kills: 2, damage: 1000 })).toBe(50 + 16 + 2);
  });
  it('tiers are monotone', () => {
    expect(masteryTier(0).tier).toBe(0);
    expect(masteryTier(3).tier).toBe(1);
    expect(masteryTier(9999).tier).toBe(MASTERY_TIERS.length - 1);
  });
});

describe('mastery on the server', () => {
  it('accumulates per fighter and shows on the public profile', async () => {
    const s = store();
    await s.signup('maspl1', 'password', 'maspl1');
    s.applyMatchResults([{ account: 'maspl1', fighterId: 'boulder', outcome: 'win', kills: 3, damage: 2500 }]);
    s.applyMatchResults([{ account: 'maspl1', fighterId: 'boulder', outcome: 'loss' }]);
    expect(s.profile('maspl1')!.fighters.boulder.mastery).toBe(50 + 24 + 5 + 30);
    const pub = s.publicProfile('maspl1');
    expect(pub.nickname).toBe('maspl1');
    expect(pub.fighters.boulder?.mastery).toBe(109);
    expect(() => s.publicProfile('nobody-here')).toThrow();
  });
});
