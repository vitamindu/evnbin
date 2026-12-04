import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore } from '../../../server/accounts';
import { SKINS, SKIN_SHOP_OPEN, getSkin, isSkinReleased } from '../../../src/data/skins';
import { SHOP_ITEMS } from '../../../src/data/shop';
import { PASS_TIERS, freeReward, premiumReward } from '../../../src/data/pass';
import { MAX_POWER, upgradeCost } from '../../../src/data/power';
import { boxTotals, rollFighterBox } from '../../../src/data/boxes';

const dirs: string[] = [];
const store = () => {
  const d = mkdtempSync(join(tmpdir(), 'fg-skin-'));
  dirs.push(d);
  return new AccountStore(d, Date.now, () => {});
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'ok';
};

describe('skins and admin', () => {
  it('mineack991 is admin (any case) and owns every skin', async () => {
    const s = store();
    const r = await s.signup('MineAck991', 'secret1', '관리자');
    expect(r.profile.admin).toBe(true);
    expect(r.profile.skins).toEqual(SKINS.map((k) => k.id));
    const key = 'mineack991';
    const p = s.equipSkin(key, 'hinako', 'hinako_sakura');
    expect(p.skinSel?.hinako).toBe('hinako_sakura');
    expect(s.skinFor(key, 'hinako')).toBe('hinako_sakura');
    expect(s.equipSkin(key, 'hinako', null).skinSel?.hinako).toBeUndefined();
  });

  it('normal accounts cannot wear or (while the shop is closed) buy skins', async () => {
    const s = store();
    const r = await s.signup('normal1', 'secret1', '보통');
    expect(r.profile.admin).toBeUndefined();
    expect(code(() => s.equipSkin('normal1', 'hinako', 'hinako_sakura'))).toBe('not_owned');
    expect(code(() => s.buySkin('normal1', 'hinako_sakura'))).toBe(SKIN_SHOP_OPEN ? 'not_enough_gems' : 'shop_closed');
    expect(s.skinFor('normal1', 'hinako')).toBeUndefined();
  });

  it('rejects a skin on the wrong fighter or an unknown skin', async () => {
    const s = store();
    await s.signup('mineack991', 'secret1', '관리자');
    expect(code(() => s.equipSkin('mineack991', 'rivet', 'hinako_sakura'))).toBe('bad_request');
    expect(code(() => s.equipSkin('mineack991', 'hinako', 'nope'))).toBe('bad_request');
  });
});

describe('ZEUS ORBIT (정식 출시)', () => {
  const zeus = 'orbit_zeus';
  const giveCrystals = (s: AccountStore, k: string, n: number) => {
    (s as unknown as { data: { users: Record<string, { profile: { crystals: number } }> } }).data.users[k]!.profile.crystals = n;
  };

  it('is a released legendary skin with the thunder theme; unreleased flag still works for future skins', () => {
    expect(isSkinReleased(getSkin(zeus)!)).toBe(true);
    expect(getSkin(zeus)).toMatchObject({ fighterId: 'orbit', rarity: 'legendary', price: 1000, effects: { theme: 'thunder' } });
    expect(isSkinReleased({ released: false })).toBe(false);
    expect(isSkinReleased({})).toBe(true);
    for (const k of SKINS.filter((x) => x.id !== 'volley_ember')) expect(isSkinReleased(k)).toBe(true);
  });

  it('is in the shop but not in the season pass rewards or the box contents', () => {
    expect(SHOP_ITEMS.some((i) => i.kind === 'skin' && i.skinId === zeus)).toBe(true);
    for (let t = 1; t <= PASS_TIERS; t++) {
      expect(freeReward(t).skin).not.toBe(zeus);
      expect(premiumReward(t).skin).not.toBe(zeus);
    }
    for (let i = 0; i < 200; i++) for (const it of rollFighterBox(Math.random)) expect(['coins', 'gems']).toContain(it.kind);
  });

  it('a normal account buys it with 1000 diamonds and then wears it', async () => {
    const s = store();
    await s.signup('zeus1', 'secret1', '제우스');
    expect(code(() => s.buySkin('zeus1', zeus))).toBe('not_enough_gems');
    giveCrystals(s, 'zeus1', 1500);
    const p = s.buySkin('zeus1', zeus);
    expect(p.crystals).toBe(500);
    expect(p.skins).toContain(zeus);
    expect(code(() => s.buySkin('zeus1', zeus))).toBe('already_owned');
    expect(s.equipSkin('zeus1', 'orbit', zeus).skinSel?.orbit).toBe(zeus);
    expect(s.skinFor('zeus1', 'orbit')).toBe(zeus);
  });

  it('the admin owns and wears it', async () => {
    const s = store();
    const r = await s.signup('mineack991', 'secret1', '관리자');
    expect(r.profile.skins).toContain(zeus);
    expect(s.equipSkin('mineack991', 'orbit', zeus).skinSel?.orbit).toBe(zeus);
    expect(code(() => s.buySkin('mineack991', zeus))).toBe('already_owned');
  });
});

describe('unreleased skins (HIGH NOON VOLLEY)', () => {
  const skin = 'volley_ember';
  const giveCrystals = (s: AccountStore, k: string, n: number) => {
    (s as unknown as { data: { users: Record<string, { profile: { crystals: number } }> } }).data.users[k]!.profile.crystals = n;
  };

  it('is flagged unreleased in the data with the ember theme; every other skin is released', () => {
    expect(isSkinReleased(getSkin(skin)!)).toBe(false);
    expect(getSkin(skin)).toMatchObject({ fighterId: 'volley', name: 'HIGH NOON VOLLEY', rarity: 'legendary', price: 1000, effects: { theme: 'ember' }, model: { type: 'glb', body: 'models/volley_ember.glb' } });
    for (const k of SKINS.filter((x) => x.id !== skin)) expect(isSkinReleased(k)).toBe(true);
  });

  it('is not in the shop, the season pass rewards or the box contents', () => {
    expect(SHOP_ITEMS.some((i) => i.kind === 'skin' && i.skinId === skin)).toBe(false);
    for (let t = 1; t <= PASS_TIERS; t++) {
      expect(freeReward(t).skin).not.toBe(skin);
      expect(premiumReward(t).skin).not.toBe(skin);
    }
    for (let i = 0; i < 200; i++) for (const it of rollFighterBox(Math.random)) expect(['coins', 'gems']).toContain(it.kind);
  });

  it('a normal account cannot buy it (direct or shop) even with enough diamonds', async () => {
    const s = store();
    await s.signup('volley1', 'secret1', '볼리');
    giveCrystals(s, 'volley1', 5000);
    expect(code(() => s.buySkin('volley1', skin))).toBe('shop_closed');
    expect(code(() => s.buyShopItem('volley1', `skin:${skin}`))).toBe('bad_request');
    expect(s.profile('volley1')!.crystals).toBe(5000);
    expect(s.profile('volley1')!.skins ?? []).not.toContain(skin);
  });

  it('a normal account cannot wear it even if the id was planted in its profile; it is hidden from the profile', async () => {
    const s = store();
    await s.signup('volley2', 'secret1', '볼리둘');
    (s as unknown as { data: { users: Record<string, { profile: { skins?: string[] } }> } }).data.users['volley2']!.profile.skins = [skin, 'hinako_sakura'];
    expect(code(() => s.equipSkin('volley2', 'volley', skin))).toBe('not_owned');
    expect(s.skinFor('volley2', 'volley')).toBeUndefined();
    expect(s.profile('volley2')!.skins).toEqual(['hinako_sakura']);
  });

  it('the admin owns and wears it', async () => {
    const s = store();
    const r = await s.signup('mineack991', 'secret1', '관리자');
    expect(r.profile.skins).toContain(skin);
    expect(s.equipSkin('mineack991', 'volley', skin).skinSel?.volley).toBe(skin);
    expect(s.skinFor('mineack991', 'volley')).toBe(skin);
    expect(code(() => s.buySkin('mineack991', skin))).toBe('already_owned');
  });
});

describe('buying skins', () => {
  it.runIf(SKIN_SHOP_OPEN)('buys with diamonds once (coins untouched), then can wear it', async () => {
    const s = store();
    await s.signup('buyer1', 'secret1', '구매자');
    (s as unknown as { data: { users: Record<string, { profile: { crystals: number } }> } }).data.users['buyer1']!.profile.crystals = 130;
    const coins = s.profile('buyer1')!.coins;
    const p = s.buySkin('buyer1', 'hinako_sakura');
    expect(p.crystals).toBe(30);
    expect(p.coins).toBe(coins);
    expect(p.skins).toEqual(['hinako_sakura']);
    expect(code(() => s.buySkin('buyer1', 'hinako_sakura'))).toBe('already_owned');
    expect(s.equipSkin('buyer1', 'hinako', 'hinako_sakura').skinSel?.hinako).toBe('hinako_sakura');
  });
});

describe('profile photo', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  it('stores a small image data URL and clears it with null', async () => {
    const s = store();
    await s.signup('photo1', 'secret1', '사진');
    expect(s.setAvatar('photo1', PNG).avatar).toBe(PNG);
    expect(s.profile('photo1')?.avatar).toBe(PNG);
    expect(s.setAvatar('photo1', null).avatar).toBeUndefined();
  });
  it('rejects non-images, other schemes and oversized data', async () => {
    const s = store();
    await s.signup('photo2', 'secret1', '사진둘');
    expect(code(() => s.setAvatar('photo2', 'https://example.com/a.png'))).toBe('bad_request');
    expect(code(() => s.setAvatar('photo2', 'data:image/svg+xml;base64,PHN2Zz4='))).toBe('bad_request');
    expect(code(() => s.setAvatar('photo2', 'data:image/png;base64,' + 'A'.repeat(70_000)))).toBe('bad_request');
    expect(code(() => s.setAvatar('photo2', 42))).toBe('bad_request');
  });
});

describe('upgrades', () => {
  const coinsOf = (s: AccountStore, k: string) => s.profile(k)!.coins;
  const setCoins = (s: AccountStore, k: string, c: number) => {
    (s as unknown as { data: { users: Record<string, { profile: { coins: number } }> } }).data.users[k]!.profile.coins = c;
  };
  it('costs coins, +1 level, stops at max', async () => {
    const s = store();
    await s.signup('lvl1', 'secret1', '레벨');
    setCoins(s, 'lvl1', 100_000);
    let total = 0;
    for (let lv = 1; lv < MAX_POWER; lv++) {
      total += upgradeCost(lv)!;
      expect(s.upgradeFighter('lvl1', 'rivet').fighters.rivet.power).toBe(lv + 1);
    }
    expect(coinsOf(s, 'lvl1')).toBe(100_000 - total);
    expect(code(() => s.upgradeFighter('lvl1', 'rivet'))).toBe('max_level');
  });
  it('not enough coins', async () => {
    const s = store();
    await s.signup('lvl2', 'secret1', '레벨둘');
    setCoins(s, 'lvl2', upgradeCost(1)! - 1);
    expect(code(() => s.upgradeFighter('lvl2', 'rivet'))).toBe('not_enough_coins');
    expect(code(() => s.upgradeFighter('lvl2', 'nobody'))).toBe('bad_request');
  });
  it('admin upgrades for free (unlimited coins)', async () => {
    const s = store();
    await s.signup('mineack991', 'secret1', '관리자');
    const before = coinsOf(s, 'mineack991');
    for (let lv = 1; lv < MAX_POWER; lv++) s.upgradeFighter('mineack991', 'hinako');
    expect(s.profile('mineack991')!.fighters.hinako.power).toBe(MAX_POWER);
    expect(coinsOf(s, 'mineack991')).toBe(before);
  });
});

describe('fighter boxes', () => {
  it('a win gives +1 box; opening needs a box and adds coins/diamonds', async () => {
    const s = store();
    await s.signup('boxer1', 'secret1', '상자');
    expect(code(() => s.openBox('boxer1'))).toBe('no_boxes');
    s.applyMatchResults([{ account: 'boxer1', fighterId: 'rivet', outcome: 'loss' }]);
    expect(s.profile('boxer1')!.boxes ?? 0).toBe(0);
    s.applyMatchResults([{ account: 'boxer1', fighterId: 'rivet', outcome: 'win' }]);
    const before = s.profile('boxer1')!;
    expect(before.boxes).toBe(1);
    const r = s.openBox('boxer1');
    expect(r.items.length).toBeGreaterThanOrEqual(3);
    const t = boxTotals(r.items);
    expect(r.profile.boxes).toBe(0);
    expect(r.profile.coins).toBe(before.coins + t.coins);
    expect(r.profile.crystals).toBe(before.crystals + t.gems);
    expect(code(() => s.openBox('boxer1'))).toBe('no_boxes');
  });
  it('admin has no unlimited boxes (only unlimited coins/diamonds)', async () => {
    const s = store();
    await s.signup('mineack991', 'secret1', '관리자');
    expect(code(() => s.openBox('mineack991'))).toBe('no_boxes');
    s.applyMatchResults([{ account: 'mineack991', fighterId: 'rivet', outcome: 'win' }]);
    expect(s.openBox('mineack991').profile.boxes).toBe(0);
    expect(code(() => s.openBox('mineack991'))).toBe('no_boxes');
  });
});
