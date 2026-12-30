import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, openBattle, pump, setSuperCharge, takeOver, teleport, waitCameraSettled } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/** KINGER(docs/27)·MASQUE(docs/28)의 렌더·조작 확인. takeOver 뒤에는 pump(ms)만큼만 시간이 흐른다 */
const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

async function start(page: Page, id: 'kinger' | 'masque', dummies: { x: number; y: number }[]) {
  await openBattle(page, id);
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await page.evaluate((spots) => {
    const b = (window as QaWindow).__fgBattle!;
    b.sim.units.filter((u) => u.type === 'dummy').forEach((d, i) => {
      if (d.type !== 'dummy') return;
      d.behavior = 'idle';
      const s = spots[i] ?? { x: 0, y: -40 - i };
      d.pos = { x: b.player.pos.x + s.x, y: b.player.pos.y + s.y };
      d.spawn = { ...d.pos };
    });
  }, dummies);
  await waitCameraSettled(page);
  await takeOver(page);
}
const act = (page: Page, which: 'queueAttack' | 'queueSuper' | 'queueSkill', x: number, y: number) =>
  page.evaluate(([w, ax, ay]) => (window as QaWindow).__fgBattle![w as 'queueAttack']({ x: ax as number, y: ay as number }), [which, x, y] as const);
const aim = (page: Page, which: 'attack' | 'super', x: number, y: number, line = false) =>
  page.evaluate(([w, ax, ay, l]) => {
    const b = (window as QaWindow).__fgBattle!;
    b.view.setAim({ unitId: b.playerId, which: w as 'attack', aim: { x: ax as number, y: ay as number }, ...(l ? { kindOverride: 'line' as const } : {}) });
  }, [which, x, y, line] as const);
const noAim = (page: Page) => page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));
const player = (page: Page) => page.evaluate(() => { const p = (window as QaWindow).__fgBattle!.player; return { ammo: p.ammo, morph: p.morph?.id, charge: !!p.soulCharge, finale: p.finale?.left, hp: p.hp, maxHp: p.maxHp, haste: p.hasteMult }; });
const count = (page: Page, type: string) => page.evaluate((t) => (window as QaWindow).__qa!.events.filter((e) => e.type === t).length, type);

test('KINGER: 찌르기·표식·영혼 사출·왕좌 강하', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'kinger', [{ x: 1.9, y: 0 }, { x: 4.5, y: 0.4 }]);
  await aim(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'kinger-aim.png');
  await noAim(page);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 190);
  await shot(page, testInfo, 'kinger-thrust.png');
  expect(await count(page, 'thrust')).toBe(1);
  await pump(page, 300);
  await shot(page, testInfo, 'kinger-mark.png');
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 260);
  await shot(page, testInfo, 'kinger-pop.png');
  expect(await count(page, 'markPop')).toBe(1);
  // 스킬 버튼을 누르고 있으면 모으고, 떼면 나간다(진짜 터치 입력)
  await pump(page, 600);
  const at = await page.evaluate(() => { const r = document.querySelector('.battle .stick-skill, .battle .is-ring')!.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + 50, y: at.y }] });
  await pump(page, 900);
  expect((await player(page)).charge).toBe(true);
  await shot(page, testInfo, 'kinger-charge.png');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pump(page, 120);
  await shot(page, testInfo, 'kinger-soulshot.png');
  await pump(page, 500);
  expect((await player(page)).charge).toBe(false);
  expect(await count(page, 'stun')).toBe(1);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 0.9, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'kinger-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 0.9, 0);
  await pump(page, 270);
  await shot(page, testInfo, 'kinger-super.png');
  await pump(page, 260);
  await shot(page, testInfo, 'kinger-super-land.png');
});

test('KINGER: 영혼을 밟으면 변신하고, 궁극기를 쓸 수 있으며, 탄창도 그 파이터 것이 된다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'kinger', [{ x: 1.9, y: 0 }, { x: 4.5, y: 0.6 }]);
  await page.evaluate(() => { (window as QaWindow).__fgBattle!.sim.units.find((u) => u.type === 'dummy')!.hp = 100; });
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 600);
  await shot(page, testInfo, 'kinger-soul.png');
  await page.evaluate(() => { const s = (window as QaWindow).__fgBattle!.sim; s.souls[0]!.fighterId = 'masque'; const p = (window as QaWindow).__fgBattle!.player; p.hp = 1000; p.lastCombatTick = s.tick; });
  const before = await player(page);
  await expect(page.locator('.ub-ammo > i')).toHaveCount(3);
  await page.evaluate(() => { const b = (window as QaWindow).__fgBattle!; b.player.pos = { ...b.sim.souls[0]!.pos }; });
  await pump(page, 500);
  await shot(page, testInfo, 'kinger-morphing.png');
  await pump(page, 1200);
  await expect(page.locator('.ub-ammo.has-fourth > i')).toHaveCount(4);
  await expect(page.locator('.stick-skill')).toHaveClass(/is-locked/);
  await shot(page, testInfo, 'kinger-grizzle.png');
  const after = await player(page);
  expect(after.morph).toBe('masque');
  expect(after.maxHp).toBe(before.maxHp);
  expect(after.hp).toBe(1000 + before.maxHp * 0.15);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 200);
  await shot(page, testInfo, 'kinger-grizzle-attack.png');
  await pump(page, 500);
  await act(page, 'queueSuper', 0.8, 0);
  await pump(page, 200);
  await shot(page, testInfo, 'kinger-morph-super.png');
  await pump(page, 1000);
  await expect(page.locator('.ub-ammo > i')).toHaveCount(3);
  expect((await player(page)).morph).toBeUndefined();
  await shot(page, testInfo, 'kinger-back.png');
});

test('MASQUE: 네 발·일자 저격·무대', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'masque', [{ x: 6, y: 0 }, { x: 4.2, y: -0.2 }]);
  await aim(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'masque-aim.png');
  await noAim(page);
  for (let i = 0; i < 4; i++) {
    await act(page, 'queueAttack', 1, 0);
    await pump(page, i === 3 ? 170 : 200);
    if (i === 0 || i === 3) await shot(page, testInfo, `masque-shot${i + 1}.png`);
    await pump(page, 340);
    if (i === 2) await shot(page, testInfo, 'masque-ready4.png');
  }
  expect((await player(page)).haste).toBe(1.25);
  await aim(page, 'attack', 1, 0, true);
  await act(page, 'queueSkill', 1, 0);
  await pump(page, 260);
  await shot(page, testInfo, 'masque-cast.png');
  await noAim(page);
  await pump(page, 230);
  await shot(page, testInfo, 'masque-line.png');
  expect(await count(page, 'lineShot')).toBe(1);
  expect(await count(page, 'root')).toBeGreaterThan(0);
  await pump(page, 600);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'masque-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 1, 0);
  await pump(page, 900);
  expect((await player(page)).finale).toBe(4);
  await aim(page, 'super', 1, 0.2, true);
  await pump(page, 40);
  await expect(page.locator('.stick-attack')).toHaveClass(/is-locked/);
  await shot(page, testInfo, 'masque-stage.png');
  // 궁극기 중 평타 버튼은 먹지 않는다
  const n = await count(page, 'attack');
  await page.locator('.stick-attack').tap({ force: true });
  await pump(page, 300);
  expect(await count(page, 'attack')).toBe(n);
  await noAim(page);
  for (let i = 0; i < 4; i++) {
    await act(page, 'queueSuper', 1, 0);
    await pump(page, 200);
    if (i === 3) await shot(page, testInfo, 'masque-stage-shot4.png');
    await pump(page, 560);
  }
  expect((await player(page)).finale).toBeUndefined();
});

test('KINGER·MASQUE 카드·상세 화면', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  for (const [id, name, group] of [['kinger', 'KINGER', '암살자'], ['masque', 'MASQUE', '딜러']] as const) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator('.role-chip')).toHaveText(group);
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    await shot(page, testInfo, `card-${id}.png`);
    // 모두 한 화면에 들어오고, 누른 줄의 설명만 펼쳐진다
    const rows = page.locator('.detail .ability');
    for (let i = 0; i < (await rows.count()); i++) {
      await rows.nth(i).tap();
      await expect(page.locator('.detail .ability-desc:visible')).toHaveCount(1);
      const bottom = await rows.last().evaluate((e) => e.getBoundingClientRect().bottom);
      expect(bottom).toBeLessThanOrEqual(800);
    }
    await rows.first().tap();
    await shot(page, testInfo, `card-${id}-open.png`);
    await rows.first().tap();
    await expect(page.locator('.detail .ability-desc:visible')).toHaveCount(0);
    await page.locator('.detail .btn-back').tap();
  }
});
