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

  it('예전 전적 정리: 봇전·비랭크전 기록을 지우고 합계에서도 뺀다(다시 켜도 유지)', async () => {
    const { s, d } = mk();
    await s.signup('hist3', 'secret1', '옛날');
    const data = (s as unknown as { data: { users: Record<string, { history?: MatchRecord[]; historyTotals?: unknown }> } }).data;
    const old = [rec(1, 'win'), { ...rec(2, 'win'), ranked: false }, { ...rec(3, 'loss'), ranked: false }, rec(4, 'loss')];
    data.users.hist3!.history = old;
    data.users.hist3!.historyTotals = { games: 10, wins: 6, draws: 0, losses: 4, kills: 20, deaths: 10, damage: 50000, mvps: 2 };
    (s as unknown as { save(): void }).save();
    const again = new AccountStore(d, Date.now, () => {});
    const h = again.history('hist3');
    expect(h.records.map((r) => r.at)).toEqual([1001, 1004]);
    // 지운 두 판(승 1·패 1, KO 4, 쓰러짐 2, 피해 10000)을 합계에서 뺀다
    expect(h.totals).toEqual({ games: 8, wins: 5, draws: 0, losses: 3, kills: 16, deaths: 8, damage: 40000, mvps: 2 });
    // 이미 깨끗하면 바뀌지 않는다
    expect(purgeHistory({ history: h.records, historyTotals: h.totals })).toBe(false);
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
