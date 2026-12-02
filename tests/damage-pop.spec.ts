import { waitBattleReady } from './battle-helpers';
import { expect, tapToLobby, test } from './fixtures';

/** 피해·회복 숫자는 나와 관련된 것만 뜬다(내가 입힌 피해, 내가 입은 피해, 내가 받거나 준 회복) */
test('다른 사람끼리의 피해·회복 숫자는 안 뜨고, 나와 관련된 것만 뜬다', async ({ page }) => {
  await page.goto('/?qa');
  await tapToLobby(page);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'rivet');
  const visible = () => page.locator('.pop:not([hidden])').count();
  expect(await visible()).toBe(0);
  const res = await page.evaluate(() => {
    const b = (window as any).__fgBattle;
    const me = b.playerId as number;
    const dummy = b.state.units.find((u: { type: string }) => u.type === 'dummy');
    const pos = { ...b.player.pos };
    const count = () => document.querySelectorAll('.pop:not([hidden])').length;
    const hit = (targetId: number, sourceId: number, isSuper = false) => ({ type: 'hit', targetId, sourceId, damage: 500, pos, isSuper, killed: false });
    const out: Record<string, number> = {};
    // 남이 남에게(더미 → 더미 대신 엉뚱한 id 사용), 남 궁극기, 남이 받은 회복
    b.onEvents([hit(dummy.id, 9991), hit(dummy.id, 9991, true), { type: 'heal', targetId: dummy.id, amount: 300, pos }]);
    out.others = count();
    b.onEvents([hit(dummy.id, me)]);
    out.dealt = count();
    b.onEvents([hit(me, 9991)]);
    out.taken = count();
    b.onEvents([{ type: 'heal', targetId: me, amount: 300, pos }]);
    out.heal = count();
    // 내가 아군(여기서는 더미 자리)에게 준 회복도 나와 관련된 것이라 뜬다
    b.onEvents([{ type: 'heal', targetId: dummy.id, sourceId: me, amount: 300, pos: { x: pos.x + 3, y: pos.y } }]);
    out.healGiven = count();
    return out;
  });
  expect(res).toEqual({ others: 0, dealt: 1, taken: 2, heal: 3, healGiven: 4 });
});
