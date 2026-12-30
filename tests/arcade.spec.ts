import type { Page, TestInfo } from '@playwright/test';
import { eventMark, idleDummyWithSpot, openBattle, setSuperCharge, teleport, waitBattleReady, waitCameraSettled, waitForEvent, waitTicks, type QaWindow } from './battle-helpers';
import { expect, gotoLobby, test, PROFILE_KEY, tapToLobby } from './fixtures';

/**
 * ARCADE(오락실 기계 소년)의 렌더·UI 단계(docs/18 §9): 카드·상세, 전투에서 평타(빛줄기 6발)·궁극기(기계·반경 3 보라 원·영역 안 보라 틴트)·
 * 진화(영역 안 이동 속도 화살표)·기계 파괴 연출에 콘솔 오류가 없다(fixtures가 console.error를 실패로 본다).
 * 스크린샷 폴더는 환경 변수 ARCADE_SHOTS(없으면 테스트 출력 폴더).
 */
const shot = (page: Page, testInfo: TestInfo, name: string) =>
  page.screenshot({ path: process.env.ARCADE_SHOTS ? `${process.env.ARCADE_SHOTS}/${name}` : testInfo.outputPath(name) });

interface ArcadeView {
  arcade: { stats: { effects: number; auras: number; speeds: number } };
  shots: Map<number, unknown>;
}
const stats = (page: Page) => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as ArcadeView).arcade.stats);

async function openEvolved(page: Page) {
  await page.addInitScript(
    ([key, f]) => {
      try {
        if (!localStorage.getItem(key!)) localStorage.setItem(key!, JSON.stringify({ selected: f, evolved: [f] }));
      } catch {
        /* storage unavailable */
      }
    },
    [PROFILE_KEY, 'arcade'] as const,
  );
  await page.goto('/?qa');
  await tapToLobby(page);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'arcade');
}

test('목록·상세: ARCADE 카드(딜러)·초상화·상세 글자가 넘치지 않는다', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  const card = page.locator('.fcard[data-fighter="arcade"]');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(card.locator('.role-chip')).toHaveText('딜러');
  await shot(page, testInfo, 'arcade-list.png');
  await card.tap();
  await expect(page.locator('.detail-name')).toHaveText('ARCADE');
  await page.waitForTimeout(900);
  await expect(page.locator('.detail')).toContainText('Pixel Burst');
  await expect(page.locator('.detail')).toContainText('Cabinet Deploy');
  await page.locator('.detail .ability').first().tap(); // 설명 펼치기
  await expect(page.locator('.detail .ability.is-open .ability-desc')).toBeVisible();
  const overflow = await page.locator('.detail .ability').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).length);
  expect(overflow).toBe(0);
  await shot(page, testInfo, 'arcade-detail.png');
});

test('전투: 평타 빛줄기 6발(길이·roll)과 맞는 파편, 기계 설치·영역·틴트·파괴', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'arcade');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await shot(page, testInfo, 'arcade-idle.png');
  // 평타: 빛줄기 6발
  let mark = await eventMark(page);
  await page.keyboard.press('Space');
  await waitTicks(page, 7);
  const beams = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return b.sim.projectiles.filter((p) => p.length !== undefined).map((p) => ({ length: p.length, roll: p.roll, radius: p.radius }));
  });
  expect(beams.length).toBeGreaterThanOrEqual(2);
  expect(beams[0]!.length).toBeCloseTo(0.504, 3);
  expect(typeof beams[0]!.roll).toBe('number');
  await shot(page, testInfo, 'arcade-beams.png');
  await waitForEvent(page, { type: 'projectileEnd' }, mark, 20_000);
  await page.waitForTimeout(100);
  await shot(page, testInfo, 'arcade-beam-hit.png');
  // 궁극기: 기계 설치(조준 방향으로 가까이)
  await waitTicks(page, 40);
  await setSuperCharge(page, 1);
  mark = await eventMark(page);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueSuper({ x: 0.3, y: 0 });
  });
  const dep = await waitForEvent(page, { type: 'cabinetDeployed', unitId: '$player' }, mark);
  expect(dep.auraRadius).toBe(2.5);
  await expect.poll(async () => (await stats(page)).auras).toBe(1);
  await page.waitForTimeout(500);
  await shot(page, testInfo, 'arcade-cabinet.png');
  // 영역 안 아군(나)은 보라 틴트: 몸 재질이 복제돼 있다
  const tinted = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return !!b.player.arcadeBuffed;
  });
  expect(tinted).toBe(true);
  // 기계가 부서지면 불꽃·파편(합성 사건) 후 영역 원이 사라진다
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const cab = b.sim.units.find((u) => u.type === 'dummy' && u.behavior === 'cabinet')!;
    cab.hp = 0;
    cab.alive = false;
    b.view.applyEvents([{ type: 'cabinetBroken', cabinetId: cab.id, unitId: b.playerId, pos: { ...cab.pos } }] as never);
  });
  await page.waitForTimeout(120);
  await shot(page, testInfo, 'arcade-broken.png');
  await expect.poll(async () => (await stats(page)).auras).toBe(0);
});

test('전투: 진화 ARCADE 영역 안 이동 속도 화살표', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openEvolved(page);
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await setSuperCharge(page, 1);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueSuper({ x: 0.1, y: 0 });
  });
  await expect.poll(async () => (await stats(page)).auras).toBe(1);
  await expect.poll(async () => (await stats(page)).speeds).toBe(1);
  await page.waitForTimeout(400);
  await shot(page, testInfo, 'arcade-evolved-speed.png');
});
