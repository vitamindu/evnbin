import { FIGHTERS } from '../src/data/fighters';
import type { Page, TestInfo } from '@playwright/test';
import { Fingers, eventMark, idleDummyWithSpot, openBattle, setSuperCharge, teleport, waitCameraSettled, waitForEvent, waitTicks, type QaWindow } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/**
 * VELIKA(인공 암살 병기)의 렌더·UI 단계(docs/16 §9): 목록 전체(분류 인파이터)·카드·상세,
 * 전투 진입 후 E1/E2/R/평타 사용 시 콘솔 오류 없음(fixtures가 console.error를 실패로 본다),
 * HUD(강화 평타 링·점·Q 태그, R 직후 Q2 점등, E 버튼 단계 태그), R 영역·치명타 표시 렌더.
 * 스크린샷 폴더는 환경 변수 VELIKA_SHOTS(없으면 테스트 출력 폴더).
 */
const shot = (page: Page, testInfo: TestInfo, name: string) =>
  page.screenshot({ path: process.env.VELIKA_SHOTS ? `${process.env.VELIKA_SHOTS}/${name}` : testInfo.outputPath(name) });

interface VelikaView {
  velika: { stats: { chains: number; cages: number; effects: number } };
}
const fx = (page: Page) => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as VelikaView).velika.stats);

test('목록 전체: VELIKA 카드(인파이터)·초상화·상세, CHAINER도 인파이터, 모든 카드가 화면 안', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fcard[data-fighter="velika"]')).toBeVisible();
  await expect(page.locator('.fcard[data-fighter]')).toHaveCount(FIGHTERS.length);
  const grid = page.locator('.fighter-grid');
  await shot(page, testInfo, 'velika-list-top.png');
  for (const card of await page.locator('.fcard').all()) {
    await card.evaluate((c) => ((c.parentElement as HTMLElement).scrollTop = (c as HTMLElement).offsetTop - 16));
    const b = (await card.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1280);
    expect(b.y).toBeGreaterThanOrEqual(115);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
  }
  await grid.evaluate((e) => (e.scrollTop = e.scrollHeight));
  await page.waitForTimeout(300);
  await shot(page, testInfo, 'velika-list-bottom.png');
  const rows = await page.locator('.fcard').evaluateAll((cs) => cs.map((c) => Math.round((c as HTMLElement).offsetTop)));
  expect(new Set(rows).size).toBe(Math.ceil(FIGHTERS.length / 6)); // 6열
  const card = page.locator('.fcard[data-fighter="velika"]');
  expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(card.locator('.role-chip')).toHaveText('인파이터');
  await expect(page.locator('.fcard[data-fighter="chainer"] .role-chip')).toHaveText('인파이터');
  await card.tap();
  await expect(page.locator('.detail-name')).toHaveText('VELIKA');
  await page.waitForTimeout(900);
  await expect(page.locator('.detail .role-chip')).toHaveText('인파이터');
  await expect(page.locator('.detail')).not.toContainText('Anchor Hook');
  await expect(page.locator('.detail')).toContainText('Crescent Sweep');
  await expect(page.locator('.detail')).toContainText('Octagon Lock');
  await shot(page, testInfo, 'velika-detail.png');
});

test('전투 HUD: 강화 평타 링·점·Q 태그, R 직후 Q2 점등, E 버튼 단계, 갈고리 사슬·벽 포즈', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'velika');
  await shot(page, testInfo, 'velika-battle-idle.png');
  await expect(page.locator('.stick-skill')).toBeVisible();
  await expect(page.locator('.stick-skill .stick-tag')).toHaveText('E1');
  await expect(page.locator('.stick-attack.is-empower')).toHaveCount(0);
  // 강화 평타 2회 5초
  await page.evaluate(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    const t = (window as QaWindow).__fgBattle!.sim.tick;
    p.empowerUntilTick = t + 150;
    p.empowerLeft = 2;
  });
  await expect(page.locator('.stick-attack.is-empower')).toHaveCount(1);
  await expect(page.locator('.stick-attack .empower-dot.is-on')).toHaveCount(2);
  await expect(page.locator('.stick-attack .stick-q')).toHaveText('Q1');
  await page.evaluate(() => ((window as QaWindow).__fgBattle!.player.empowerLeft = 1));
  await expect(page.locator('.stick-attack .empower-dot.is-on')).toHaveCount(1);
  await expect(page.locator('.stick-attack .stick-q')).toHaveText('Q2');
  await shot(page, testInfo, 'velika-hud-empower.png');
  // R 직후 Q2 점등
  await page.evaluate(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    p.empowerLeft = 0;
    p.cageQ2 = true;
  });
  await expect(page.locator('.stick-attack.is-cage-q2 .stick-q')).toHaveText('Q2');
  await shot(page, testInfo, 'velika-hud-q2.png');
  await page.evaluate(() => ((window as QaWindow).__fgBattle!.player.cageQ2 = undefined));
  await expect(page.locator('.stick-attack.is-cage-q2')).toHaveCount(0);
  // 벽에 붙은 상태: E2 표시 + 사슬
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const p = b.player;
    p.hookAttachedUntilTick = b.sim.tick + 60;
    p.hookAnchor = { x: p.pos.x + 1.5, y: p.pos.y };
    p.facing = 0;
  });
  await expect(page.locator('.stick-skill .stick-tag')).toContainText('E2');
  await expect.poll(async () => (await fx(page)).chains).toBe(1);
  await page.waitForTimeout(200);
  await shot(page, testInfo, 'velika-hook-attached.png');
  await page.evaluate(() => ((window as QaWindow).__fgBattle!.player.hookAttachedUntilTick = undefined));
  await expect.poll(async () => (await fx(page)).chains).toBe(0);
  // E 쿨다운 표시
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.hookReadyTick = b.sim.tick + 150;
  });
  await expect(page.locator('.stick-skill.is-cooldown')).toHaveCount(1);
});

test('전투: E1·E2·평타·R 사용, 영역·치명타 표시 렌더(콘솔 오류 없음)', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'velika');
  const { dummy, spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  // 평타(부채꼴 베기)
  let mark = await eventMark(page);
  await page.keyboard.press('Space');
  await waitForEvent(page, { type: 'velikaSweepWarn', unitId: '$player' }, mark);
  await page.waitForTimeout(120);
  await shot(page, testInfo, 'velika-sweep-warn.png');
  await waitForEvent(page, { type: 'melee', unitId: '$player' }, mark);
  // W 경고 범위 표시(합성 사건): 선딜 부채꼴이 효과로 생긴다
  const warned = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { velika: { stats: { effects: number } } };
    const before = v.velika.stats.effects;
    b.view.applyEvents([{ type: 'velikaSweepWarn', unitId: b.playerId, from: { ...b.player.pos }, dir: 0, range: 3, arc: 120, outerFrom: 2.2, startTick: b.sim.tick, fireTick: b.sim.tick + 9 }] as never);
    b.view.applyEvents([{ type: 'velikaSweepWarn', unitId: b.playerId + 999, from: { ...b.player.pos }, dir: 1, range: 3, arc: 120, outerFrom: 2.2, startTick: b.sim.tick, fireTick: b.sim.tick + 9 }] as never);
    return v.velika.stats.effects - before;
  });
  expect(warned).toBeGreaterThanOrEqual(2);
  // 발차기 사건(합성): 예외 없이 충격 이펙트
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const d = b.sim.units.find((u) => u.team !== b.player.team)!;
    b.view.applyEvents([{ type: 'velikaKick', unitId: b.playerId, targetId: d.id, dir: 0, strike: 1 }, { type: 'velikaKick', unitId: b.playerId, targetId: d.id, dir: 0, strike: 2 }] as never);
  });
  await page.waitForTimeout(100);
  await shot(page, testInfo, 'velika-kick.png');
  // E1(갈고리, 벽이 없으면 헛스윙) → E2는 벽에 못 붙으면 불가: 헛스윙 이벤트만 확인
  mark = await eventMark(page);
  await page.keyboard.press('KeyF');
  await waitForEvent(page, { type: 'hookLaunch', unitId: '$player' }, mark);
  await waitTicks(page, 20);
  // E2 돌진(엔진 상태를 벽에 붙은 상태로 바꿔 렌더만 확인)
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const p = b.player;
    p.hookReadyTick = 0;
    p.hookAttachedUntilTick = b.sim.tick + 40;
    p.hookAnchor = { x: p.pos.x, y: p.pos.y - 1 };
  });
  mark = await eventMark(page);
  await page.keyboard.press('KeyF');
  await waitForEvent(page, { type: 'velikaDash', unitId: '$player' }, mark);
  await page.waitForTimeout(100);
  await shot(page, testInfo, 'velika-dash.png');
  await waitTicks(page, 20);
  // R: 허수아비를 락온(자동 조준)해 도약 → 영역. 2.4.1: R 사거리 3이라 허수아비 2.2칸 앞(시야가 트인 직선 위)에서 쓴다
  const dl = Math.hypot(spot.x - dummy.x, spot.y - dummy.y);
  await teleport(page, dummy.x + ((spot.x - dummy.x) / dl) * 2.2, dummy.y + ((spot.y - dummy.y) / dl) * 2.2);
  await setSuperCharge(page, 1);
  mark = await eventMark(page);
  await page.keyboard.press('KeyE');
  const placed = await waitForEvent(page, { type: 'cagePlaced', unitId: '$player' }, mark, 20_000);
  expect(placed.sides).toBe(8);
  await expect.poll(async () => (await fx(page)).cages).toBe(1);
  await page.waitForTimeout(250);
  await shot(page, testInfo, 'velika-cage.png');
  expect(dummy).toBeTruthy();
  // R 직후 평타 = Q2 치명타: KARIA와 같은 치명타 표시
  await expect(page.locator('.stick-attack.is-cage-q2')).toHaveCount(1);
  mark = await eventMark(page);
  await page.keyboard.press('Space');
  await waitForEvent(page, { type: 'hit', sourceId: '$player', crit: true }, mark, 20_000);
  // 치명타 표시는 KARIA와 같은 기존 요소(pop-crit 이미지)
  await expect(page.locator('.pop .pop-crit:not([hidden])').first()).toBeVisible();
  await expect(page.locator('.pop-vcrit, .crit-flash')).toHaveCount(0);
  await shot(page, testInfo, 'velika-crit.png');
});

test('R 조작: 궁극기 스틱 드래그로 락온 후보 표시(원·락 마크)와 발동', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'velika');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await setSuperCharge(page, 1);
  const fingers = await Fingers.create(page);
  try {
    await fingers.down(1, 1010, 700);
    await fingers.move(1, 1010 - 40, 700 - 40, 6);
    await expect
      .poll(() => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { aim: { which: string } | null }).aim?.which ?? null), { timeout: 10_000 })
      .toBe('super');
    await page.waitForTimeout(200);
    await shot(page, testInfo, 'velika-aim-super.png');
    await fingers.up(1);
  } finally {
    await fingers.dispose();
  }
});

test('조준 표시: 평타·E1·E2 모양이 생긴다', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'velika');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const visible = () =>
    page.evaluate(() => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { velika: { aimGroup: { children: { visible: boolean; name: string }[] } } };
      return v.velika.aimGroup.children.filter((c) => c.visible).length;
    });
  for (const which of ['attack', 'skill'] as const) {
    await page.evaluate((w) => {
      const b = (window as QaWindow).__fgBattle!;
      b.view.setAim({ unitId: b.playerId, which: w, aim: { x: 0.8, y: 0 } });
    }, which);
    await expect.poll(visible).toBeGreaterThan(0);
    await page.waitForTimeout(150);
    await shot(page, testInfo, `velika-aim-${which}.png`);
  }
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.hookAttachedUntilTick = b.sim.tick + 100;
    b.view.setAim({ unitId: b.playerId, which: 'skill', aim: { x: 0.8, y: 0 } });
  });
  await page.waitForTimeout(200);
  await shot(page, testInfo, 'velika-aim-e2.png');
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.hookAttachedUntilTick = undefined;
    b.player.empowerLeft = 2;
    b.player.empowerUntilTick = b.sim.tick + 100;
    b.view.setAim({ unitId: b.playerId, which: 'attack', aim: { x: 0.8, y: 0 } });
  });
  await page.waitForTimeout(200);
  await shot(page, testInfo, 'velika-aim-strike.png');
});
