import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore, type AccountResult } from '../../../server/accounts';
import { EVOLUTION_TEXT, EVOLVE_COST } from '../../../src/data/evolution';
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
  ...over,
});
const coinsOf = (s: AccountStore, k: string) => s.profile(k)!.coins;
const setCoins = (s: AccountStore, k: string, n: number) => {
  (s as unknown as { data: { users: Record<string, { profile: { coins: number } }> } }).data.users[k]!.profile.coins = n;
};

describe('진화 데이터', () => {
  it('진화 비용은 공용 코인 5000개', () => {
    expect(EVOLVE_COST).toBe(5000);
  });

  it('모든 파이터에 진화 능력 설명이 있다', () => {
    for (const f of FIGHTERS) expect(EVOLUTION_TEXT[f.id].length).toBeGreaterThan(5);
  });
});

describe('진화', () => {
  it('성공: 공용 코인 5000개 소모, 진화 목록에 추가, 두 번째는 already_owned', async () => {
    const { s } = mk();
    await s.signup('evo4', 'secret1', '진화');
    setCoins(s, 'evo4', 5300);
    expect(s.isEvolved('evo4', 'volley')).toBe(false);
    const p = s.evolveFighter('evo4', 'volley');
    expect(p.evolved).toEqual(['volley']);
    expect(p.coins).toBe(300);
    expect(s.isEvolved('evo4', 'volley')).toBe(true);
    setCoins(s, 'evo4', 9000);
    expect(code(() => s.evolveFighter('evo4', 'volley'))).toBe('already_owned');
    expect(coinsOf(s, 'evo4')).toBe(9000); // 거부되면 코인은 그대로
  });

  it('코인 부족(4999개)·모르는 파이터·로그인 안 함은 거부, 파이터가 달라도 같은 공용 코인을 쓴다', async () => {
    const { s } = mk();
    await s.signup('evo5', 'secret1', '부족');
    setCoins(s, 'evo5', EVOLVE_COST - 1);
    expect(code(() => s.evolveFighter('evo5', 'volley'))).toBe('not_enough_coins');
    expect(code(() => s.evolveFighter('evo5', 'nope'))).toBe('bad_request');
    expect(code(() => s.evolveFighter('evo5', 42))).toBe('bad_request');
    expect(code(() => s.evolveFighter('ghost', 'volley'))).toBe('unauthorized');
    expect(s.profile('evo5')!.evolved).toEqual([]);
    expect(coinsOf(s, 'evo5')).toBe(EVOLVE_COST - 1);
    setCoins(s, 'evo5', EVOLVE_COST * 2);
    s.evolveFighter('evo5', 'volley');
    s.evolveFighter('evo5', 'rivet');
    expect(coinsOf(s, 'evo5')).toBe(0);
    expect(s.profile('evo5')!.evolved).toEqual(['volley', 'rivet']);
  });

  it('관리자는 코인 없이 진화(코인은 안 줄어든다)', async () => {
    const { s } = mk();
    await s.signup('mineack991', 'secret1', '관리자');
    const before = coinsOf(s, 'mineack991');
    const p = s.evolveFighter('mineack991', 'karia');
    expect(p.evolved).toEqual(['karia']);
    expect(p.coins).toBe(before);
    expect(code(() => s.evolveFighter('mineack991', 'karia'))).toBe('already_owned');
  });

  it('경기 결과는 더 이상 파이터 코인을 주지 않는다(공용 코인 보상만)', async () => {
    const { s } = mk();
    await s.signup('evo2', 'secret1', '무지급');
    const out = s.applyMatchResults([res('evo2')], true);
    expect(Object.keys(out.get('evo2')!).sort()).toEqual(['rankDelta', 'rankPoints']);
    expect('fighterCoins' in s.profile('evo2')!).toBe(false);
    expect(s.profile('evo2')!.fighters.volley!.games).toBe(1);
  });

  it('게스트(계정 없음)는 건너뛴다', () => {
    const { s } = mk();
    expect(s.applyMatchResults([res('nobody')], true).size).toBe(0);
  });

  it('경기 시작용: 진화한 계정의 파이터만 evolved, 게스트·모르는 계정은 false', async () => {
    const { s } = mk();
    await s.signup('evo6', 'secret1', '경기');
    setCoins(s, 'evo6', EVOLVE_COST);
    s.evolveFighter('evo6', 'rivet');
    expect(s.isEvolved('evo6', 'rivet')).toBe(true);
    expect(s.isEvolved('evo6', 'volley')).toBe(false);
    expect(s.isEvolved('guest-1', 'rivet')).toBe(false);
  });

  it('저장·재시작 뒤에도 유지된다', async () => {
    const { s, d } = mk();
    await s.signup('evo7', 'secret1', '영구');
    setCoins(s, 'evo7', EVOLVE_COST + 7);
    s.evolveFighter('evo7', 'shard');
    const again = new AccountStore(d, Date.now, () => {});
    expect(again.profile('evo7')!.evolved).toEqual(['shard']);
    expect(again.profile('evo7')!.coins).toBe(7);
  });

  it('옛 저장 파일: 진화 필드가 없으면 빈 값, 엉뚱한 값은 정리, 2.1.0의 fighterCoins는 버려진다', async () => {
    const { s, d } = mk();
    await s.signup('evo8', 'secret1', '옛계정');
    const file = join(d, 'accounts.json');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { users: Record<string, { profile: Record<string, unknown> }> };
    delete raw.users.evo8!.profile.evolved;
    writeFileSync(file, JSON.stringify(raw));
    expect(new AccountStore(d, Date.now, () => {}).profile('evo8')!.evolved).toEqual([]);
    raw.users.evo8!.profile.fighterCoins = { volley: 12 };
    raw.users.evo8!.profile.evolved = ['volley', 'volley', 'nope', 7];
    writeFileSync(file, JSON.stringify(raw));
    const dirty = new AccountStore(d, Date.now, () => {});
    expect('fighterCoins' in dirty.profile('evo8')!).toBe(false);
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
