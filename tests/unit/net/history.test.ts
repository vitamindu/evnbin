import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore, purgeHistory } from '../../../server/accounts';
import { HISTORY_KEEP, type MatchRecord } from '../../../src/net/accountApi';
import { summarize, timeAgo } from '../../../src/ui/overlays/historyMath';

const dirs: string[] = [];
const mk = () => {
  const d = mkdtempSync(join(tmpdir(), 'fg-hist-'));
  dirs.push(d);
  return { d, s: new AccountStore(d, Date.now, () => {}) };
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const rec = (i: number, outcome: MatchRecord['outcome']): MatchRecord => ({
  at: 1000 + i,
  mode: 'teamfight',
  mapId: 'arena',
  outcome,
  score: [outcome === 'win' ? 10 : 3, outcome === 'win' ? 3 : 10],
  fighterId: 'rivet',
  kills: 2,
  deaths: 1,
  damage: 5000,
  ranked: true,
  mvp: i % 5 === 0,
  players: [],
});

describe('match history', () => {
  it(`keeps the newest ${HISTORY_KEEP}, totals count every game, survives restart`, async () => {
    const { s, d } = mk();
    await s.signup('hist1', 'secret1', '기록');
    for (let i = 0; i < HISTORY_KEEP + 5; i++) s.recordMatch('hist1', rec(i, i % 3 === 0 ? 'loss' : 'win'));
    const h = s.history('hist1');
    expect(h.records).toHaveLength(HISTORY_KEEP);
    expect(h.records[0]!.at).toBe(1000 + HISTORY_KEEP + 4); // 새 것이 앞
    expect(h.totals.games).toBe(HISTORY_KEEP + 5);
    expect(h.totals.losses).toBe(12);
    expect(h.totals.wins).toBe(23);
    expect(h.totals.kills).toBe(2 * (HISTORY_KEEP + 5));
    expect(h.totals.mvps).toBe(7);
    const again = new AccountStore(d, Date.now, () => {});
    expect(again.history('hist1').totals.games).toBe(HISTORY_KEEP + 5);
    expect(again.history('nobody').records).toEqual([]);
  });

  it('봇전·비랭크전은 전적에 남기지 않는다', async () => {
    const { s } = mk();
    await s.signup('hist2', 'secret1', '랭커');
    s.recordMatch('hist2', { ...rec(1, 'win'), ranked: false }); // 비랭크
    s.recordMatch('hist2', { ...rec(2, 'win'), players: [{ name: '봇', fighterId: 'rivet', ally: false, me: false, bot: true, kills: 0, deaths: 0, damage: 0 }] }); // 봇 포함
    s.recordMatch('hist2', rec(3, 'loss')); // 랭크
    const h = s.history('hist2');
    expect(h.records.map((r) => r.at)).toEqual([1003]);
    expect(h.totals.games).toBe(1);
    expect(h.totals.losses).toBe(1);
    expect(h.totals.wins).toBe(0);
  });

  it('예전 전적 초기화(30판 기준): 봇전·비랭크전 기록을 지우고 합계를 남은 기록으로 다시 센다, 한 번만', async () => {
    const { s, d } = mk();
    await s.signup('hist3', 'secret1', '옛날');
    const data = (s as unknown as { data: { users: Record<string, { history?: MatchRecord[]; historyTotals?: unknown; historyReset?: number }> } }).data;
    const old = [rec(1, 'win'), { ...rec(2, 'win'), ranked: false }, { ...rec(3, 'loss'), ranked: false }, rec(4, 'loss')];
    data.users.hist3!.history = old;
    data.users.hist3!.historyTotals = { games: 90, wins: 60, draws: 0, losses: 30, kills: 200, deaths: 100, damage: 500000, mvps: 20 };
    delete data.users.hist3!.historyReset;
    (s as unknown as { save(): void }).save();
    const again = new AccountStore(d, Date.now, () => {});
    const h = again.history('hist3');
    expect(h.records.map((r) => r.at)).toEqual([1001, 1004]);
    // 합계는 남은 두 판(승 1·패 1)만으로 다시 센다(30판보다 오래된 판은 합계에서 사라진다)
    expect(h.totals).toEqual({ games: 2, wins: 1, draws: 0, losses: 1, kills: 4, deaths: 2, damage: 10000, mvps: 0 });
    // 한 번만: 그 뒤 쌓이는 판은 합계에 그대로 더해지고, 다시 켜도 초기화되지 않는다
    again.recordMatch('hist3', rec(5, 'win'));
    const third = new AccountStore(d, Date.now, () => {});
    expect(third.history('hist3').totals.games).toBe(3);
    expect(purgeHistory({ history: h.records, historyTotals: h.totals, historyReset: 1 })).toBe(false);
  });

  it('summary math', () => {
    expect(summarize({ games: 4, wins: 3, draws: 0, losses: 1, kills: 9, deaths: 4, damage: 10000, mvps: 1 })).toEqual({ winRate: 75, kd: 2.25, avgDamage: 2500, avgKills: 2.3 });
    expect(summarize({ games: 0, wins: 0, draws: 0, losses: 0, kills: 0, deaths: 0, damage: 0, mvps: 0 })).toEqual({ winRate: 0, kd: 0, avgDamage: 0, avgKills: 0 });
    expect(timeAgo(0, 30_000)).toBe('방금');
    expect(timeAgo(0, 5 * 60_000)).toBe('5분 전');
    expect(timeAgo(0, 3 * 3600_000)).toBe('3시간 전');
    expect(timeAgo(0, 2 * 86400_000)).toBe('2일 전');
  });
});
