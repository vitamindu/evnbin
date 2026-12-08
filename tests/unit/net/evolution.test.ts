import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore, type AccountResult } from '../../../server/accounts';
import { COIN_TIERS, EVOLUTION_TEXT, EVOLVE_COST, coinName, coinsForDamage, isCoinMatch } from '../../../src/data/evolution';
import { FIGHTERS, getFighter } from '../../../src/data/fighters';
import { rosterSpawns } from '../../../src/net/roster';

const dirs: string[] = [];
const mk = () => {
  const d = mkdtempSync(join(tmpdir(), 'fg-evo-'));
  dirs.push(d);
  return { d, s: new AccountStore(d, Date.now, () => {}) };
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
const res = (account: string, over: Partial<AccountResult> = {}): AccountResult => ({
  account,
  fighterId: 'volley',
  outcome: 'win',
  damage: 0,
  coinMatch: true,
  ...over,
});
const coins = (s: AccountStore, k: string) => s.profile(k)!.fighterCoins ?? {};

describe('파이터 코인 데이터', () => {
  it('단계 경계값: 29999→10, 30000→15, 39999→15, 40000→20, 49999→20, 50000→30, 0→10', () => {
    expect(coinsForDamage(0)).toBe(10);
    expect(coinsForDamage(29999)).toBe(10);
    expect(coinsForDamage(30000)).toBe(15);
    expect(coinsForDamage(39999)).toBe(15);
    expect(coinsForDamage(40000)).toBe(20);
    expect(coinsForDamage(49999)).toBe(20);
    expect(coinsForDamage(50000)).toBe(30);
    expect(coinsForDamage(999999)).toBe(30);
    expect(coinsForDamage(NaN)).toBe(10);
    expect(COIN_TIERS.map((t) => t.coins)).toEqual([30, 20, 15, 10]);
  });

  it('코인 이름은 파이터 이름 + " COIN"', () => {
    expect(coinName('volley')).toBe('VOLLEY COIN');
    expect(coinName('karia')).toBe('KARIA COIN');
  });

  it('모든 파이터에 진화 능력 설명이 있다', () => {
    for (const f of FIGHTERS) expect(EVOLUTION_TEXT[f.id].length).toBeGreaterThan(5);
  });

  it('코인 경기 = 랭크 경기이고 봇 없음', () => {
    expect(isCoinMatch(true, 0)).toBe(true);
    expect(isCoinMatch(true, 1)).toBe(false);
    expect(isCoinMatch(false, 0)).toBe(false);
    expect(isCoinMatch(undefined, 0)).toBe(false);
  });
});

describe('파이터 코인 지급', () => {
  it('랭크(코인 경기) 승리만: 딜량 단계대로, 쓴 파이터의 코인으로', async () => {
    const { s } = mk();
    await s.signup('evo1', 'secret1', '코인');
    const out = s.applyMatchResults([res('evo1', { damage: 29999 })], true);
    expect(out.get('evo1')!.fighterCoins).toBe(10);
    s.applyMatchResults([res('evo1', { damage: 30000 })], true);
    s.applyMatchResults([res('evo1', { damage: 40000 })], true);
    s.applyMatchResults([res('evo1', { damage: 50000 })], true);
    expect(coins(s, 'evo1').volley).toBe(10 + 15 + 20 + 30);
  });

  it('패배·무승부·비랭크·봇전은 지급 없음(결과에도 fighterCoins 없음)', async () => {
    const { s } = mk();
    await s.signup('evo2', 'secret1', '무지급');
    expect(s.applyMatchResults([res('evo2', { outcome: 'loss', damage: 60000 })], true).get('evo2')!.fighterCoins).toBeUndefined();
    expect(s.applyMatchResults([res('evo2', { outcome: 'draw', damage: 60000 })], true).get('evo2')!.fighterCoins).toBeUndefined();
    expect(s.applyMatchResults([res('evo2', { coinMatch: false, damage: 60000 })], false).get('evo2')!.fighterCoins).toBeUndefined();
    expect(s.applyMatchResults([res('evo2', { coinMatch: undefined, damage: 60000 })], true).get('evo2')!.fighterCoins).toBeUndefined();
    expect(coins(s, 'evo2')).toEqual({});
    // 기존 보상(트로피)은 그대로
    expect(s.profile('evo2')!.fighters.volley!.games).toBe(4);
  });

  it('게스트(계정 없음)는 건너뛴다', async () => {
    const { s } = mk();
    const out = s.applyMatchResults([res('nobody')], true);
    expect(out.size).toBe(0);
  });

  it('파이터마다 따로 쌓인다', async () => {
    const { s } = mk();
    await s.signup('evo3', 'secret1', '따로');
    s.applyMatchResults([res('evo3', { fighterId: 'volley' }), res('evo3', { fighterId: 'rivet', damage: 50000 })], true);
    s.applyMatchResults([res('evo3', { fighterId: 'volley' })], true);
    expect(coins(s, 'evo3')).toEqual({ volley: 20, rivet: 30 });
  });
});

describe('진화', () => {
  const give = (s: AccountStore, k: string, id: string, n: number) => {
    const u = (s as unknown as { data: { users: Record<string, { profile: { fighterCoins?: Record<string, number> } }> } }).data.users[k]!;
    (u.profile.fighterCoins ??= {})[id] = n;
  };

  it('성공: 코인 100개 소모, 진화 목록에 추가, 두 번째는 already_owned', async () => {
    const { s } = mk();
    await s.signup('evo4', 'secret1', '진화');
    give(s, 'evo4', 'volley', 130);
    expect(s.isEvolved('evo4', 'volley')).toBe(false);
    const p = s.evolveFighter('evo4', 'volley');
    expect(p.evolved).toEqual(['volley']);
    expect(p.fighterCoins!.volley).toBe(130 - EVOLVE_COST);
    expect(s.isEvolved('evo4', 'volley')).toBe(true);
    give(s, 'evo4', 'volley', 500);
    expect(code(() => s.evolveFighter('evo4', 'volley'))).toBe('already_owned');
    expect(coins(s, 'evo4').volley).toBe(500); // 거부되면 코인은 그대로
  });

  it('코인 부족(99개)·다른 파이터 코인·모르는 파이터·로그인 안 함은 거부', async () => {
    const { s } = mk();
    await s.signup('evo5', 'secret1', '부족');
    give(s, 'evo5', 'volley', EVOLVE_COST - 1);
    expect(code(() => s.evolveFighter('evo5', 'volley'))).toBe('not_enough_fighter_coins');
    give(s, 'evo5', 'rivet', 500);
    expect(code(() => s.evolveFighter('evo5', 'volley'))).toBe('not_enough_fighter_coins'); // 파이터마다 따로
    expect(code(() => s.evolveFighter('evo5', 'nope'))).toBe('bad_request');
    expect(code(() => s.evolveFighter('evo5', 42))).toBe('bad_request');
    expect(code(() => s.evolveFighter('ghost', 'volley'))).toBe('unauthorized');
    expect(s.profile('evo5')!.evolved).toEqual([]);
  });

  it('관리자는 코인 없이 진화(코인은 안 줄어든다)', async () => {
    const { s } = mk();
    await s.signup('mineack991', 'secret1', '관리자');
    const p = s.evolveFighter('mineack991', 'karia');
    expect(p.evolved).toEqual(['karia']);
    expect(p.fighterCoins!.karia ?? 0).toBe(0);
    expect(code(() => s.evolveFighter('mineack991', 'karia'))).toBe('already_owned');
  });

  it('경기 시작용: 진화한 계정의 파이터만 evolved, 게스트·모르는 계정은 false', async () => {
    const { s } = mk();
    await s.signup('evo6', 'secret1', '경기');
    give(s, 'evo6', 'rivet', 100);
    s.evolveFighter('evo6', 'rivet');
    expect(s.isEvolved('evo6', 'rivet')).toBe(true);
    expect(s.isEvolved('evo6', 'volley')).toBe(false);
    expect(s.isEvolved('guest-1', 'rivet')).toBe(false);
  });

  it('저장·재시작 뒤에도 유지된다', async () => {
    const { s, d } = mk();
    await s.signup('evo7', 'secret1', '영구');
    give(s, 'evo7', 'shard', 100);
    s.evolveFighter('evo7', 'shard');
    s.applyMatchResults([res('evo7', { fighterId: 'rivet' })], true);
    const again = new AccountStore(d, Date.now, () => {});
    expect(again.profile('evo7')!.evolved).toEqual(['shard']);
    expect(again.profile('evo7')!.fighterCoins).toEqual({ rivet: 10 });
  });

  it('기존 저장 파일(진화 필드 없음) 로드: 빈 값으로 마이그레이션, 엉뚱한 값은 정리', async () => {
    const { s, d } = mk();
    await s.signup('evo8', 'secret1', '옛계정');
    const file = join(d, 'accounts.json');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { users: Record<string, { profile: Record<string, unknown> }> };
    delete raw.users.evo8!.profile.fighterCoins;
    delete raw.users.evo8!.profile.evolved;
    writeFileSync(file, JSON.stringify(raw));
    const old = new AccountStore(d, Date.now, () => {});
    expect(old.profile('evo8')!.fighterCoins).toEqual({});
    expect(old.profile('evo8')!.evolved).toEqual([]);
    // 나쁜 값
    raw.users.evo8!.profile.fighterCoins = { volley: 12.7, nope: 5, rivet: -3, shard: 'x' };
    raw.users.evo8!.profile.evolved = ['volley', 'volley', 'nope', 7];
    writeFileSync(file, JSON.stringify(raw));
    const dirty = new AccountStore(d, Date.now, () => {});
    expect(dirty.profile('evo8')!.fighterCoins).toEqual({ volley: 12 });
    expect(dirty.profile('evo8')!.evolved).toEqual(['volley']);
  });
});

describe('경기 전달', () => {
  it('rosterSpawns가 evolved를 sim 스폰에 넘긴다(없으면 필드 없음)', () => {
    const sp = rosterSpawns([
      { team: 0, fighterId: 'rivet', bot: false, evolved: true },
      { team: 1, fighterId: 'volley', bot: true },
    ]);
    expect(sp[0]!.evolved).toBe(true);
    expect('evolved' in sp[1]!).toBe(false);
  });
});

describe('서버 경기 생성', () => {
  it('Match: 명단의 evolved가 시뮬레이션·방 정보·스냅샷 유닛에 실린다(봇은 무시)', async () => {
    const { Match } = await import('../../../server/match');
    const sent: string[] = [];
    const m = new Match(
      {
        seed: 3,
        mapId: 'blossom-arena',
        mode: 'teamfight',
        roster: [
          { playerId: 'a', name: 'A', team: 0, fighterId: 'rivet', bot: false, evolved: true },
          { playerId: 'x', name: 'BOT', team: 0, fighterId: 'volley', bot: true, evolved: true },
          { playerId: 'b', name: 'B', team: 1, fighterId: 'boulder', bot: false },
        ],
      },
      { send: (_pid, data) => sent.push(data), isConnected: () => true, onEnd: () => {} },
    );
    expect(m.info.roster.map((r) => r.evolved)).toEqual([true, undefined, undefined]);
    const [ua, ux, ub] = m.sim.units as unknown as { evolved?: boolean; maxHp: number }[];
    expect(ua!.evolved).toBe(true);
    expect(ux!.evolved).toBeUndefined();
    expect(ub!.evolved).toBeUndefined();
    expect(ua!.maxHp).toBe(Math.round(getFighter('rivet').hp * 1.1));
    m.step();
    m.step();
    const snap = (JSON.parse(sent[sent.length - 1]!) as { snap: { units: { evolved?: boolean }[] } }).snap;
    expect(snap.units[0]!.evolved).toBe(true);
  });
});
