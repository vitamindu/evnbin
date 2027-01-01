import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, openBattle, pump, setSuperCharge, takeOver, teleport, waitCameraSettled } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/**
 * TREMOR·KILN·BELLOWS·BEACON·COG(docs/25)의 렌더·조작 확인.
 * 이펙트가 짧아서 렌더 루프를 손으로 돌린다: takeOver 뒤에는 pump(ms)를 부른 만큼만 시간이 흐른다.
 */

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

/** 적(연습용 허수아비)을 나를 기준으로 놓는다 */
async function placeDummies(page: Page, at: { x: number; y: number }[]) {
  await page.evaluate((spots) => {
    const b = (window as QaWindow).__fgBattle!;
    const ds = b.sim.units.filter((u) => u.type === 'dummy');
    ds.forEach((d, i) => {
      if (d.type !== 'dummy') return;
      d.behavior = 'idle';
      const s = spots[i] ?? { x: 0, y: -40 - i };
      d.pos = { x: b.player.pos.x + s.x, y: b.player.pos.y + s.y };
      d.spawn = { ...d.pos };
    });
  }, at);
}

async function start(page: Page, id: 'tremor' | 'kiln' | 'bellows' | 'beacon' | 'cog' | 'bobbin', dummies: { x: number; y: number }[]) {
  await openBattle(page, id);
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await placeDummies(page, dummies);
  await waitCameraSettled(page);
  await takeOver(page);
}
const attack = (page: Page, x: number, y: number) => page.evaluate(([ax, ay]) => (window as QaWindow).__fgBattle!.queueAttack({ x: ax!, y: ay! }), [x, y]);
const superAt = (page: Page, x: number, y: number) => page.evaluate(([ax, ay]) => (window as QaWindow).__fgBattle!.queueSuper({ x: ax!, y: ay! }), [x, y]);
const count = (page: Page, type: string) => page.evaluate((t) => (window as QaWindow).__qa!.events.filter((e) => e.type === t).length, type);
const shapes = (page: Page, which: 'attack' | 'super', x: number, y: number) =>
  page.evaluate(([w, ax, ay]) => {
    const b = (window as QaWindow).__fgBattle!;
    b.view.setAim({ unitId: b.playerId, which: w as 'attack', aim: { x: ax as number, y: ay as number } });
  }, [which, x, y] as const);
const noAim = (page: Page) => page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));

test('TREMOR: 북 치기(예고 원 → 충격)와 큰북(끌어당기고 마지막 타격)', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'tremor', [{ x: 1.6, y: 0.3 }, { x: -1.1, y: 1 }, { x: 0.5, y: -4 }]);
  await shapes(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'tremor-aim.png');
  await noAim(page);
  await attack(page, 1, 0);
  await pump(page, 200);
  await shot(page, testInfo, 'tremor-windup.png');
  expect(await count(page, 'quake')).toBe(0);
  await pump(page, 235);
  await shot(page, testInfo, 'tremor-hit.png');
  expect(await count(page, 'quake')).toBe(1);
  expect(await count(page, 'hit')).toBeGreaterThanOrEqual(2);
  await setSuperCharge(page, 1);
  await superAt(page, 1, 0);
  await pump(page, 400);
  await shot(page, testInfo, 'tremor-super.png');
  await pump(page, 500);
  await shot(page, testInfo, 'tremor-super-end.png');
  expect(await count(page, 'quake')).toBe(1); // 궁극기는 끌어당기기만 한다
});

test('KILN: 흙구슬이 굴러가 터지고, 흙벽이 섰다가 사라진다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'kiln', [{ x: 5.9, y: -0.1 }]);
  await shapes(page, 'attack', 0.5, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'kiln-aim.png');
  await shapes(page, 'super', 0, 0.35);
  await pump(page, 40);
  await shot(page, testInfo, 'kiln-aim-wall.png');
  await noAim(page);
  await attack(page, 0.5, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'kiln-throw.png');
  await pump(page, 400);
  await shot(page, testInfo, 'kiln-roll.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.some((p) => p.clay))).toBe(true);
  for (let i = 0; i < 60 && (await count(page, 'explode')) === 0; i++) await pump(page, 34);
  await pump(page, 100);
  await shot(page, testInfo, 'kiln-burst.png');
  await setSuperCharge(page, 1);
  await superAt(page, 0, 0.35);
  await pump(page, 500);
  await shot(page, testInfo, 'kiln-wall.png');
  const clay = () => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { shop: { clayCount: number } }).shop.clayCount);
  expect(await clay()).toBeGreaterThanOrEqual(2);
  await pump(page, 10_200);
  expect(await clay()).toBe(0);
  await shot(page, testInfo, 'kiln-wall-gone.png');
});

test('BELLOWS: 나란한 불티 여섯과 바람 띠', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'bellows', [{ x: 5, y: 0 }]);
  await shapes(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'bellows-aim.png');
  await noAim(page);
  await attack(page, 1, 0);
  await pump(page, 430);
  await shot(page, testInfo, 'bellows-attack.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.length)).toBeGreaterThanOrEqual(4);
  await pump(page, 800);
  await setSuperCharge(page, 1);
  await superAt(page, 1, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'bellows-super.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.some((p) => p.gale))).toBe(true);
});

test('BEACON: 모이는 세 줄기, 새는 조종하는 동안 화면이 따라가고 다시 눌러도 안 터지고 적에게 닿으면 터진다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'beacon', [{ x: 5, y: 0 }]);
  await shapes(page, 'attack', 0.6, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'beacon-aim.png');
  await noAim(page);
  await attack(page, 0.6, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'beacon-attack.png');
  await pump(page, 800);
  await setSuperCharge(page, 1);
  await superAt(page, -1, 0);
  await pump(page, 70);
  await page.evaluate(() => ((window as QaWindow).__fgBattle!.controls.move = { x: 0, y: 1 }));
  const from = await page.evaluate(() => ({ ...(window as QaWindow).__fgBattle!.player.pos }));
  await pump(page, 330);
  await shot(page, testInfo, 'beacon-bird.png');
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return { bird: b.player.birdId, pos: { ...b.player.pos }, charge: b.player.superCharge };
  });
  expect(st.bird).toBeDefined();
  expect(Math.hypot(st.pos.x - from.x, st.pos.y - from.y)).toBeLessThan(0.01); // 본체는 제자리
  // 다시 눌러도 터지지 않는다
  await setSuperCharge(page, 1);
  await page.keyboard.press('e');
  await pump(page, 70);
  expect(await count(page, 'explode')).toBe(0);
  // 새 앞에 적을 놓으면 닿아서 터진다
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const p = b.sim.projectiles.find((x) => x.bird)!;
    const d = b.sim.units.find((u) => u.type === 'dummy')!;
    const l = Math.hypot(p.vel.x, p.vel.y);
    d.pos = { x: p.pos.x + (p.vel.x / l) * 1, y: p.pos.y + (p.vel.y / l) * 1 };
  });
  await pump(page, 100);
  await shot(page, testInfo, 'beacon-burst.png');
  expect(await count(page, 'explode')).toBe(1);
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.player.birdId)).toBeUndefined();
});

test('COG: 톱니가 갈라지고, 태엽을 감을수록 단계 표시가 찬다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'cog', [{ x: 3.5, y: 0 }]);
  await shapes(page, 'super', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'cog-aim-super.png');
  await noAim(page);
  await attack(page, 1, 0);
  await pump(page, 300);
  await shot(page, testInfo, 'cog-attack.png');
  for (let i = 0; i < 20 && (await count(page, 'hit')) === 0; i++) await pump(page, 34);
  await pump(page, 100);
  await shot(page, testInfo, 'cog-split.png');
  for (let i = 1; i <= 3; i++) {
    await setSuperCharge(page, 1);
    await superAt(page, 0, i % 2 ? 0.6 : -0.6);
    await pump(page, 800);
    expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.player.cogStage)).toBe(i);
    if (i < 3) await shot(page, testInfo, `cog-stage${i}.png`);
  }
  await expect(page.locator('.stick-attack .ring-gap')).toHaveCount(3);
  await placeDummies(page, [{ x: 0.2, y: -3.5 }]);
  await attack(page, 0.06, -1);
  for (let i = 0; i < 40 && !(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.filter((p) => p.gear).length)); i++) await pump(page, 34);
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.filter((p) => p.gear).length)).toBe(6);
  await pump(page, 100);
  await shot(page, testInfo, 'cog-stage3-split.png');
});

test('BOBBIN: 재단 가위(체력 비율)와 왕복 박음질', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'bobbin', [{ x: 4, y: 0 }, { x: 0.5, y: -4 }]);
  await shapes(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'bobbin-aim.png');
  await noAim(page);
  await attack(page, 1, 0);
  await pump(page, 270);
  await shot(page, testInfo, 'bobbin-attack.png');
  await pump(page, 500);
  const hit = await page.evaluate(() => (window as QaWindow).__qa!.events.filter((e) => e.type === 'hit').map((e) => (e as { damage: number }).damage));
  expect(hit).toEqual([2400]); // 6000 × 40%
  await setSuperCharge(page, 1);
  await shapes(page, 'super', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'bobbin-aim-super.png');
  await noAim(page);
  const from = await page.evaluate(() => ({ ...(window as QaWindow).__fgBattle!.player.pos }));
  await superAt(page, 1, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'bobbin-super-out.png');
  await pump(page, 420);
  await shot(page, testInfo, 'bobbin-super-back.png');
  await pump(page, 700);
  await shot(page, testInfo, 'bobbin-super-end.png');
  const to = await page.evaluate(() => ({ ...(window as QaWindow).__fgBattle!.player.pos }));
  expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThan(0.02);
  expect(await count(page, 'hit')).toBe(3);
});

test('신규 6명 카드·상세 화면', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  const list = [['tremor', 'TREMOR', '탱커'], ['kiln', 'KILN', '딜러'], ['bellows', 'BELLOWS', '서포터'], ['beacon', 'BEACON', '딜러'], ['cog', 'COG', '딜러'], ['bobbin', 'BOBBIN', '딜러']] as const;
  for (const [id, name, group] of list) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    if (id === 'tremor') await shot(page, testInfo, 'card-list.png');
    await expect(card.locator('.role-chip')).toHaveText(group);
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    await shot(page, testInfo, `card-${id}.png`);
    await page.locator('.detail .btn-back').tap();
  }
});
