import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, openBattle, pump, setSuperCharge, takeOver, teleport, waitCameraSettled } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/** SIZZLE·DOZE·HIVE·KETTLE·RALLY(docs/29)의 렌더·조작 확인. takeOver 뒤에는 pump(ms)만큼만 시간이 흐른다 */
const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });
type Id = 'sizzle' | 'doze' | 'hive' | 'kettle' | 'rally';

async function start(page: Page, id: Id, dummies: { x: number; y: number }[]) {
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
const act = (page: Page, which: 'queueAttack' | 'queueSuper', x: number, y: number) =>
  page.evaluate(([w, ax, ay]) => (window as QaWindow).__fgBattle![w as 'queueAttack']({ x: ax as number, y: ay as number }), [which, x, y] as const);
const aim = (page: Page, which: 'attack' | 'super', x: number, y: number) =>
  page.evaluate(([w, ax, ay]) => {
    const b = (window as QaWindow).__fgBattle!;
    b.view.setAim({ unitId: b.playerId, which: w as 'attack', aim: { x: ax as number, y: ay as number } });
  }, [which, x, y] as const);
const noAim = (page: Page) => page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));
const me = (page: Page) => page.evaluate(() => { const p = (window as QaWindow).__fgBattle!.player; return { ammo: p.ammo, heat: p.heat ?? 0, hp: p.hp, maxHp: p.maxHp, drink: !!p.drink, last: p.flame?.lastTick ?? -1, tick: (window as QaWindow).__fgBattle!.sim.tick }; });
const count = (page: Page, type: string) => page.evaluate((t) => (window as QaWindow).__qa!.events.filter((e) => e.type === t).length, type);
const marks = (page: Page) => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { kitchen: { markers: string[] } }).kitchen.markers.map((k) => k.split(':')[0]!));
const centre = (page: Page, sel: string) => page.evaluate((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel);

test('SIZZLE: 공격 스틱을 누르는 동안 불길이 나가고, 기름에 불이 붙는다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'sizzle', [{ x: 3, y: 0.2 }, { x: 4.6, y: -0.3 }]);
  await aim(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'sizzle-aim.png');
  await noAim(page);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 0.62, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'sizzle-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 0.62, 0);
  await pump(page, 200);
  await shot(page, testInfo, 'sizzle-bottle.png');
  await pump(page, 700);
  await shot(page, testInfo, 'sizzle-oil.png');
  const at = await centre(page, '.battle .stick-attack .stick-base');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + 60, y: at.y }] });
  await pump(page, 800);
  await shot(page, testInfo, 'sizzle-fire.png');
  expect(await marks(page)).toEqual(expect.arrayContaining(['flame', 'gauge']));
  expect(await count(page, 'ignite')).toBe(1);
  await pump(page, 250);
  const during = await me(page);
  expect(during.ammo).toBeLessThan(2.3);
  // 손을 떼면 바로 멈추고, 떼는 순간 한 번 더 나가지 않는다
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pump(page, 300);
  const after = await me(page);
  expect(after.tick - after.last).toBeGreaterThan(6);
  expect(await marks(page)).not.toContain('flame');
  await shot(page, testInfo, 'sizzle-burn.png');
  // 톡 치면 0.5초만 뿜는다
  await pump(page, 2500);
  const full = await me(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pump(page, 480);
  const tapped = await me(page);
  expect(full.ammo - tapped.ammo).toBeGreaterThan(0.3);
  expect(full.ammo - tapped.ammo).toBeLessThan(0.6);
});

test('SIZZLE: 스페이스를 누르는 동안에도 불길이 나간다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'sizzle', [{ x: 3, y: 0 }]);
  await page.keyboard.down('Space');
  await pump(page, 1000);
  await shot(page, testInfo, 'sizzle-fan.png');
  expect((await me(page)).ammo).toBeLessThan(2.2);
  await page.keyboard.up('Space');
  await pump(page, 100);
  const a = (await me(page)).last;
  await pump(page, 300);
  expect((await me(page)).last).toBe(a);
});

test('DOZE: 솜뭉치에 졸음이 쌓여 잠들고, 구름이 깔린다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'doze', [{ x: 3.4, y: 0 }, { x: 4.4, y: 1.6 }]);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'doze-shot.png');
  await pump(page, 500);
  // 닉네임이 있는 유닛에서는 이름 바로 옆에 붙는다
  await page.evaluate(() => { const b = (window as QaWindow).__fgBattle!; b.player.drowsy = { n: 5, untilTick: b.sim.tick + 20 }; });
  await pump(page, 60);
  await shot(page, testInfo, 'doze-pips.png');
  expect(await page.locator('.ub:not(.is-me) .ub-drowsy:not([hidden]) i.is-on').count()).toBe(3);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 800);
  expect(await page.locator('.ub-drowsy:not([hidden]) i.is-on').count()).toBe(6);
  expect(await page.locator('.ub-drowsy:not([hidden]) i').count()).toBe(8);
  await shot(page, testInfo, 'doze-six.png');
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 800);
  await shot(page, testInfo, 'doze-sleep.png');
  expect(await count(page, 'sleep')).toBe(1);
  expect(await marks(page)).toContain('sleep');
  await setSuperCharge(page, 1);
  await aim(page, 'super', 0.6, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'doze-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 0.6, 0);
  await pump(page, 500);
  await shot(page, testInfo, 'doze-cloud.png');
});

test('HIVE: 벌침 지속 피해와 꿀단지 회복', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'hive', [{ x: 4, y: 0 }, { x: 1.6, y: 1 }]);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 170);
  await shot(page, testInfo, 'hive-bee.png');
  await pump(page, 500);
  await shot(page, testInfo, 'hive-stung.png');
  expect(await marks(page)).toContain('stung');
  await page.evaluate(() => void ((window as QaWindow).__fgBattle!.player.hp -= 2000));
  await setSuperCharge(page, 1);
  const before = await me(page);
  await act(page, 'queueSuper', 0.18, 0);
  await pump(page, 130);
  await shot(page, testInfo, 'hive-jar.png');
  await pump(page, 260);
  await shot(page, testInfo, 'hive-honey.png');
  await pump(page, 400);
  expect((await me(page)).hp - before.hp).toBeGreaterThanOrEqual(1900);
});

test('KETTLE: 물을 끼얹으면 끓어오르고, 찻잔 다섯이 쫓아간다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'kettle', [{ x: 2.9, y: 0 }, { x: 5, y: 2 }]);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 100);
  await shot(page, testInfo, 'kettle-wave.png');
  await pump(page, 400);
  expect((await me(page)).heat).toBeGreaterThan(20);
  expect(await marks(page)).toEqual(expect.arrayContaining(['gauge', 'steam']));
  await page.evaluate(() => void ((window as QaWindow).__fgBattle!.player.heat = 100));
  await pump(page, 100);
  await shot(page, testInfo, 'kettle-boil.png');
  await expect(page.locator('.stick-attack.is-heat.is-heavy-ready')).toHaveCount(1);
  await expect(page.locator('.stick-attack .ring-gap')).toHaveCount(5);
  await setSuperCharge(page, 1);
  await act(page, 'queueSuper', 1, 0);
  await pump(page, 170);
  await shot(page, testInfo, 'kettle-cups.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.units.filter((u) => u.type === 'dummy' && u.behavior === 'cup' && u.alive).length)).toBe(5);
  for (let i = 0; i < 60 && (await count(page, 'cupBreak')) < 1; i++) await pump(page, 34);
  await pump(page, 60);
  await shot(page, testInfo, 'kettle-break.png');
  expect(await count(page, 'cupBreak')).toBeGreaterThan(0);
});

test('RALLY: 탁구공 두 줄 조준과 음료', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'rally', [{ x: 3.6, y: 0 }, { x: 2.6, y: 2.2 }]);
  await aim(page, 'attack', 1, 0.35);
  await pump(page, 40);
  await shot(page, testInfo, 'rally-aim.png');
  const lanes = await page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { bounceSegs: { visible: boolean }[] }).bounceSegs.filter((s) => s.visible).length);
  expect(lanes).toBeGreaterThanOrEqual(2);
  await noAim(page);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 230);
  await shot(page, testInfo, 'rally-shot.png');
  await pump(page, 800);
  await setSuperCharge(page, 1);
  await act(page, 'queueSuper', 0.45, 0);
  await pump(page, 230);
  await shot(page, testInfo, 'rally-can.png');
  await pump(page, 500);
  await shot(page, testInfo, 'rally-drink.png');
  const before = await me(page);
  await page.evaluate(() => { const b = (window as QaWindow).__fgBattle!; const z = b.sim.zones.find((x) => x.look === 'drink')!; b.player.pos = { ...z.pos }; });
  await pump(page, 200);
  await shot(page, testInfo, 'rally-buff.png');
  const after = await me(page);
  expect(after.drink).toBe(true);
  expect(after.maxHp).toBeGreaterThan(before.maxHp);
  expect(await marks(page)).toContain('drink');
});

test('신규 5명 카드·상세 화면', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  const list = [['sizzle', 'SIZZLE', '딜러'], ['doze', 'DOZE', '서포터'], ['hive', 'HIVE', '서포터'], ['kettle', 'KETTLE', '탱커'], ['rally', 'RALLY', '서포터']] as const;
  for (const [id, name, group] of list) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    if (id === 'rally') await shot(page, testInfo, 'card-list.png');
    await expect(card.locator('.role-chip')).toHaveText(group);
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    await shot(page, testInfo, `card-${id}.png`);
    await page.locator('.detail .btn-back').tap();
  }
});
