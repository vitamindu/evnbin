import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, openBattle, pump, setSuperCharge, takeOver, teleport, waitCameraSettled } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/** SKID·GAVEL·BLOT·BAIT·FOLIO(docs/30)의 렌더·조작 확인. takeOver 뒤에는 pump(ms)만큼만 시간이 흐른다 */
const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });
type Id = 'skid' | 'gavel' | 'blot' | 'bait' | 'folio';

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
const count = (page: Page, type: string) => page.evaluate((t) => (window as QaWindow).__qa!.events.filter((e) => e.type === t).length, type);
const marks = (page: Page) => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { troupe: { markers: string[] } }).troupe.markers.map((k) => k.split(':')[0]!));

const evolve = (page: Page) => page.evaluate(() => void ((window as QaWindow).__fgBattle!.player.evolved = true));

test('SKID: 접시 두 장, 급커브와 불꽃 자국, 모아 둔 궁극기 두 칸', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'skid', [{ x: 3.6, y: 0 }, { x: 2.2, y: 1.8 }]);
  await expect(page.locator('.stock-dots')).toBeHidden();
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 230);
  await shot(page, testInfo, 'skid-plates.png');
  await pump(page, 500);
  await evolve(page);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 0.3, 0.95);
  await pump(page, 40);
  await expect(page.locator('.stock-dots i.is-full')).toHaveCount(1);
  await shot(page, testInfo, 'skid-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 0.3, 0.95);
  await pump(page, 360);
  await shot(page, testInfo, 'skid-trail.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.zones.filter((z) => z.look === 'trail').length)).toBe(1);
});

test('GAVEL: 울림이 옮겨 튀고, 유죄 표시가 남는다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'gavel', [{ x: 3.6, y: 0 }, { x: 5, y: 1.8 }]);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 200);
  await shot(page, testInfo, 'gavel-echo.png');
  await pump(page, 170);
  await shot(page, testInfo, 'gavel-hop.png');
  await pump(page, 400);
  await setSuperCharge(page, 1);
  await act(page, 'queueSuper', 1, 0);
  await pump(page, 170);
  await shot(page, testInfo, 'gavel-scroll.png');
  await pump(page, 600);
  await shot(page, testInfo, 'gavel-guilty.png');
  expect(await count(page, 'guilty')).toBe(1);
  expect(await marks(page)).toContain('guilty');
});

test('BLOT: 잉크가 적에게 붙어 따라다니고, 큰 덩이는 여섯으로 갈라진다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'blot', [{ x: 3.6, y: 0 }, { x: 5, y: 1.8 }]);
  await act(page, 'queueAttack', 0.6, 0);
  await pump(page, 800);
  expect(await count(page, 'inkStick')).toBe(1);
  await shot(page, testInfo, 'blot-stick.png');
  for (let i = 0; i < 60 && (await count(page, 'explode')) < 1; i++) await pump(page, 34);
  await pump(page, 80);
  await shot(page, testInfo, 'blot-burst.png');
  await setSuperCharge(page, 1);
  await aim(page, 'super', 0.55, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'blot-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 0.55, 0);
  await pump(page, 900);
  await shot(page, testInfo, 'blot-bomb.png');
  for (let i = 0; i < 60 && (await count(page, 'explode')) < 2; i++) await pump(page, 34);
  await pump(page, 700);
  await shot(page, testInfo, 'blot-split.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.lobs.filter((l) => l.droplet).length)).toBe(6);
  for (let i = 0; i < 60 && (await count(page, 'explode')) < 8; i++) await pump(page, 34);
  await shot(page, testInfo, 'blot-splash.png');
});

test('BAIT: 낚싯대 연타, 바늘이 걸린 적에게 날아간다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'bait', [{ x: 5, y: 0 }, { x: 5.6, y: 1.6 }]);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'bait-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 1, 0);
  await pump(page, 200);
  expect(await marks(page)).toContain('rope');
  await shot(page, testInfo, 'bait-hook.png');
  for (let i = 0; i < 30 && (await count(page, 'reel')) < 1; i++) await pump(page, 34);
  await pump(page, 120);
  expect(await marks(page)).toContain('rope');
  await shot(page, testInfo, 'bait-reel.png');
  await pump(page, 400);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 100);
  await shot(page, testInfo, 'bait-whip.png');
  await pump(page, 500);
  expect(await marks(page)).not.toContain('rope');
  expect(await page.evaluate(() => { const b = (window as QaWindow).__fgBattle!; const d = b.sim.units.filter((u) => u.type === 'dummy')[0]!; return Math.hypot(d.pos.x - b.player.pos.x, d.pos.y - b.player.pos.y); })).toBeLessThan(1.6);
});

test('FOLIO: 책갈피 세 장씩, 책장이 나갔다가 돌아온다', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await start(page, 'folio', [{ x: 4, y: 0 }, { x: 5, y: 1.8 }]);
  await aim(page, 'attack', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'folio-aim.png');
  await noAim(page);
  await act(page, 'queueAttack', 1, 0);
  await pump(page, 330);
  await shot(page, testInfo, 'folio-marks.png');
  await pump(page, 800);
  await setSuperCharge(page, 1);
  await aim(page, 'super', 1, 0);
  await pump(page, 40);
  await shot(page, testInfo, 'folio-aim-super.png');
  await noAim(page);
  await act(page, 'queueSuper', 1, 0);
  await pump(page, 430);
  await shot(page, testInfo, 'folio-pages.png');
  expect(await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.filter((p) => p.boomerang?.page).length)).toBe(5);
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.projectiles.some((p) => p.boomerang?.phase === 'back'))) break;
    await pump(page, 34);
  }
  await pump(page, 270);
  await shot(page, testInfo, 'folio-back.png');
});

test('신규 5명 카드·상세 화면', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  const list = [['skid', 'SKID', '인파이터'], ['gavel', 'GAVEL', '딜러'], ['blot', 'BLOT', '딜러'], ['bait', 'BAIT', '암살자'], ['folio', 'FOLIO', '딜러']] as const;
  for (const [id, name, group] of list) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    if (id === 'folio') await shot(page, testInfo, 'card-list.png');
    await expect(card.locator('.role-chip')).toHaveText(group);
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    await shot(page, testInfo, `card-${id}.png`);
    await page.locator('.detail .btn-back').tap();
  }
});
