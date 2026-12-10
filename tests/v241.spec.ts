import type { Page, TestInfo } from '@playwright/test';
import { eventMark, idleDummyWithSpot, openBattle, setSuperCharge, teleport, waitCameraSettled, waitForEvent, waitTicks, type QaWindow } from './battle-helpers';
import { expect, test } from './fixtures';

/**
 * 패치 2.4.1 렌더/UI 정렬: 화면의 크기·위치가 sim 값(데이터)과 맞는지 본다.
 * 스크린샷 폴더는 환경 변수 V241_SHOTS(없으면 테스트 출력 폴더).
 */
const shot = (page: Page, testInfo: TestInfo, name: string) =>
  page.screenshot({ path: process.env.V241_SHOTS ? `${process.env.V241_SHOTS}/${name}` : testInfo.outputPath(name) });

test('VELIKA W 예고 부채꼴은 시전자를 따라다닌다(방향은 고정)', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'velika');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const first = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.view.applyEvents([{ type: 'velikaSweepWarn', unitId: b.playerId, from: { ...b.player.pos }, dir: 0, range: 3, arc: 120, outerFrom: 2.2, startTick: b.sim.tick, fireTick: b.sim.tick + 90 }] as never);
    const v = b.view as unknown as { velika: { warnings: { x: number; z: number; rotY: number }[] } };
    return { w: v.velika.warnings, from: { ...b.player.pos } };
  });
  expect(first.w).toHaveLength(1);
  await shot(page, testInfo, 'velika-w-warn-before.png');
  await page.evaluate(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    p.pos = { x: p.pos.x - 2, y: p.pos.y };
  });
  await waitTicks(page, 3);
  await page.waitForTimeout(150);
  const after = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { velika: { warnings: { x: number; z: number; rotY: number }[] }; units: Map<number, { model: { root: { position: { x: number; z: number } } } }> };
    const r = v.units.get(b.playerId)!.model.root.position;
    return { w: v.velika.warnings[0]!, root: { x: r.x, z: r.z } };
  });
  expect(Math.abs(after.w.x - after.root.x)).toBeLessThan(0.05);
  expect(Math.abs(after.w.z - after.root.z)).toBeLessThan(0.05);
  expect(Math.abs(after.root.x - first.from.x)).toBeGreaterThan(1.5);
  expect(after.w.rotY).toBeCloseTo(first.w[0]!.rotY, 5);
  await shot(page, testInfo, 'velika-w-warn-after.png');
});

test('MITE 폭탄: 한 변 0.8, 접촉 반지름 0.5, 비행 27틱, 유지 3초', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'mite');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const mark = await eventMark(page);
  await page.evaluate(() => (window as QaWindow).__fgBattle!.queueAttack({ x: 0.7, y: 0.7 }));
  await waitForEvent(page, { type: 'mineThrow', unitId: '$player' }, mark);
  await waitTicks(page, 30);
  const m = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return b.sim.mines.map((x) => ({ x: x.pos.x, y: x.pos.y, r: x.radius, fl: x.landTick - x.throwTick, life: x.expireTick - x.landTick }));
  });
  expect(m).toHaveLength(3);
  for (const x of m) {
    expect(x.r).toBe(0.5);
    expect(x.fl).toBe(27);
    expect(x.life).toBe(90);
  }
  expect(Math.hypot(m[0]!.x - m[1]!.x, m[0]!.y - m[1]!.y)).toBeCloseTo(0.8, 2);
  await page.waitForTimeout(100);
  await shot(page, testInfo, 'mite-3bombs.png');
});

test('ARCADE 기계: 영역 반지름 2.5 보라 원', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'arcade');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await setSuperCharge(page, 1);
  const mark = await eventMark(page);
  await page.evaluate(() => (window as QaWindow).__fgBattle!.queueSuper({ x: 0, y: 1 }));
  const dep = await waitForEvent(page, { type: 'cabinetDeployed', unitId: '$player' }, mark);
  expect(dep.auraRadius).toBe(2.5);
  await page.waitForTimeout(700);
  await shot(page, testInfo, 'arcade-aura-2_5.png');
});

test('VELIKA E2 돌진 잔상은 적 앞에서 멈춘 자리까지만 그린다', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'velika');
  const { dummy, spot } = idleDummyWithSpot();
  const dl = Math.hypot(spot.x - dummy.x, spot.y - dummy.y);
  // 허수아비 2.6칸 앞에서 벽에 붙은 상태로 E2: 사거리(적을 노리면 dashRangeLocked) 안에서 몸이 닿으면 앞에 멈춘다
  await teleport(page, dummy.x + ((spot.x - dummy.x) / dl) * 2.6, dummy.y + ((spot.y - dummy.y) / dl) * 2.6);
  await waitCameraSettled(page);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const p = b.player;
    p.hookReadyTick = 0;
    p.hookAttachedUntilTick = b.sim.tick + 40;
    p.hookAnchor = { x: p.pos.x, y: p.pos.y };
  });
  const mark = await eventMark(page);
  await page.keyboard.press('KeyF');
  const ev = await waitForEvent(page, { type: 'velikaDash', unitId: '$player' }, mark);
  await waitTicks(page, 14);
  const r = await page.evaluate((to) => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { pendingDash: Map<number, unknown> };
    return { left: v.pendingDash.size, from: { ...b.player.pos }, to };
  }, ev.to);
  expect(r.left).toBe(0);
  const full = Math.hypot(ev.to.x - ev.from.x, ev.to.y - ev.from.y);
  const ran = Math.hypot(r.from.x - ev.from.x, r.from.y - ev.from.y);
  expect(ran).toBeLessThan(full - 0.2);
  await shot(page, testInfo, 'velika-dash-stop.png');
});
