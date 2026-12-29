import type { Page, TestInfo } from '@playwright/test';
import { eventMark, idleDummyWithSpot, openBattle, setSuperCharge, teleport, waitCameraSettled, waitForEvent, waitTicks, type QaWindow } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/**
 * MITE(작은 폭탄 로봇)의 렌더·UI 단계(docs/17 §9): 카드·상세, 전투에서 평타(접촉 폭탄 3개, 양 팀 모두에게 보임)·궁극기(머리 던지기: 머리 개체·머리 없는 몸·
 * 궁극기 버튼 사용 불가 표시)·폭발 연출에 콘솔 오류가 없다(fixtures가 console.error를 실패로 본다).
 * 스크린샷 폴더는 환경 변수 MITE_SHOTS(없으면 테스트 출력 폴더).
 */
const shot = (page: Page, testInfo: TestInfo, name: string) =>
  page.screenshot({ path: process.env.MITE_SHOTS ? `${process.env.MITE_SHOTS}/${name}` : testInfo.outputPath(name) });

interface MiteView {
  mite: { stats: { mines: number; effects: number }; mineViews: { id: number; visible: boolean; landed: boolean; color: string }[] };
}
const mites = (page: Page) =>
  page.evaluate(() => {
    const m = ((window as QaWindow).__fgBattle!.view as unknown as MiteView).mite;
    return { stats: { ...m.stats }, mineViews: m.mineViews.map((v) => ({ ...v })) };
  });

test('목록·상세: MITE 카드(딜러)·초상화·상세 글자가 넘치지 않는다', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  const card = page.locator('.fcard[data-fighter="mite"]');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(card.locator('.role-chip')).toHaveText('딜러');
  await shot(page, testInfo, 'mite-list.png');
  await card.tap();
  await expect(page.locator('.detail-name')).toHaveText('MITE');
  await page.waitForTimeout(900);
  await expect(page.locator('.detail')).toContainText('Tick Mine');
  await expect(page.locator('.detail')).toContainText('Time Bomb Head');
  // 글자가 상자를 넘치지 않는다
  const overflow = await page.locator('.detail .ability').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).length);
  expect(overflow).toBe(0);
  await shot(page, testInfo, 'mite-detail.png');
});

test('전투: 평타 폭탄 3개(접촉 원·양 팀 색), 접촉 폭발, 소멸 연출(콘솔 오류 없음)', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'mite');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await shot(page, testInfo, 'mite-idle.png');
  // 허수아비가 없는 쪽(뒤)으로 던져 폭탄이 놓인 모습을 본다
  let mark = await eventMark(page);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueAttack({ x: 0, y: 1 });
  });
  const thrown = await waitForEvent(page, { type: 'mineThrow', unitId: '$player' }, mark);
  expect(thrown.mineIds).toHaveLength(3);
  await expect.poll(async () => (await mites(page)).stats.mines).toBe(3);
  await page.waitForTimeout(120);
  await shot(page, testInfo, 'mite-flight.png');
  await waitTicks(page, 14);
  const m = await mites(page);
  expect(m.mineViews.every((v) => v.visible)).toBe(true);
  expect(m.mineViews.filter((v) => v.landed)).toHaveLength(3);
  // 내 폭탄은 보는 사람 기준 우리 팀 색(파랑, SHOT_COLOR.ally)
  expect(m.mineViews[0]!.color).toBe('#1e63f0');

  await shot(page, testInfo, 'mite-landed.png');
  // 5초 뒤 피해 없이 소멸(mineBlast auto)
  mark = await eventMark(page);
  const gone = await waitForEvent(page, { type: 'mineBlast', unitId: '$player', auto: true }, mark, 20_000);
  expect(gone.targetId).toBeNull();
  await page.waitForTimeout(100);
  await shot(page, testInfo, 'mite-expire.png');
  await expect.poll(async () => (await mites(page)).stats.mines).toBe(0);
  // 합성 사건: 접촉 폭발·세트 놓임(육각형)도 예외 없이 그려진다
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const at = { ...b.player.pos };
    b.view.applyEvents([
      { type: 'mineBlast', mineId: 9001, unitId: b.playerId, pos: at, auto: false, targetId: null, radius: 0 },
      { type: 'mineSetPlaced', unitId: b.playerId, setId: 9, mineIds: [9002], pos: at, from: at, shape: 'hexagon', landTick: b.sim.tick + 9 },
    ] as never);
  });
  await page.waitForTimeout(120);
  await shot(page, testInfo, 'mite-blast.png');
});

test('전투: 접촉 폭탄이 허수아비에 터진다(피해·폭발 연출)', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'mite');
  const { dummy, spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const mark = await eventMark(page);
  await page.keyboard.press('Space');
  const placed = await waitForEvent(page, { type: 'mineSetPlaced', unitId: '$player' }, mark, 20_000);
  // 삼각형 한가운데는 비어 있다(docs/17): 가운데에 가만히 선 허수아비를 폭탄 하나 쪽으로 한 걸음 옮겨 닿게 한다
  await page.evaluate((id) => {
    const sim = (window as QaWindow).__fgBattle!.sim;
    const mine = sim.mines.find((x) => x.id === id)!;
    const d = sim.units.filter((u) => u.type === 'dummy').sort((a, b) => Math.hypot(a.pos.x - mine.pos.x, a.pos.y - mine.pos.y) - Math.hypot(b.pos.x - mine.pos.x, b.pos.y - mine.pos.y))[0]!;
    d.pos = { x: (d.pos.x + mine.pos.x) / 2, y: (d.pos.y + mine.pos.y) / 2 };
  }, placed.mineIds[0]!);
  const blast = await waitForEvent(page, { type: 'mineBlast', unitId: '$player', auto: false }, mark, 20_000);
  expect(blast.targetId).not.toBeNull();
  expect(dummy).toBeTruthy();
  await page.waitForTimeout(80);
  await shot(page, testInfo, 'mite-contact-blast.png');
});

test('전투: 궁극기 머리 — 머리 개체·머리 없는 몸·버튼 사용 불가·폭발·머리 복귀', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openBattle(page, 'mite');
  // 시작 위치 그대로(허수아비에서 멀어 머리가 한동안 굴러간다)
  await waitCameraSettled(page);
  await expect(page.locator('.stick-super.is-headless')).toHaveCount(0);
  await setSuperCharge(page, 1);
  let mark = await eventMark(page);
  // 즉발: 궁극기 버튼 위치를 탭하면 조준 없이 바로 던진다
  await page.keyboard.press('KeyE');
  const thrown = await waitForEvent(page, { type: 'headThrown', unitId: '$player' }, mark);
  expect(thrown.headId).toBeGreaterThan(0);
  await expect(page.locator('.stick-super.is-headless')).toHaveCount(1);
  await expect(page.locator('.stick-super .stick-tag')).toHaveText('머리 없음');
  // 머리가 달린 소환물 개체가 있고, 몸의 머리는 숨겨진다(머리는 가까운 허수아비를 곧바로 쫓아 터질 수 있어 던진 직후에 본다)
  const info = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const head = b.sim.units.find((u) => u.type === 'dummy' && u.behavior === 'head');
    return { head: !!head, headless: !!b.player.headless };
  });
  expect(info).toEqual({ head: true, headless: true });
  await page.waitForTimeout(500);
  await shot(page, testInfo, 'mite-head-thrown.png');
  // 머리 없는 동안 다시 눌러도 발동하지 않는다
  await setSuperCharge(page, 1);
  mark = await eventMark(page);
  await page.keyboard.press('KeyE');
  await waitTicks(page, 6);
  expect((await page.evaluate((m) => (window as QaWindow).__qa!.events.slice(m).filter((e) => e.type === 'headThrown').length, mark))).toBe(0);
  // 머리가 추적해 터진다(또는 부서지면 불발) → 몸에 머리가 돌아온다
  mark = await eventMark(page);
  await waitForEvent(page, { type: 'headRegrow', unitId: '$player' }, mark, 90_000);
  await expect(page.locator('.stick-super.is-headless')).toHaveCount(0);
  await page.waitForTimeout(150);
  await shot(page, testInfo, 'mite-head-regrow.png');
});

test('전투: 머리 폭발·불발·머리 개체 체력 막대(합성 사건, 콘솔 오류 없음)', async ({ page }, testInfo) => {
  await openBattle(page, 'mite');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const at = { x: b.player.pos.x + 1.5, y: b.player.pos.y };
    b.view.applyEvents([
      { type: 'headBlast', headId: 9100, unitId: b.playerId, pos: at, radius: 1.5, targetId: b.playerId },
      { type: 'headKilled', headId: 9101, unitId: b.playerId, pos: { x: at.x - 3, y: at.y } },
      { type: 'headRegrow', unitId: b.playerId },
    ] as never);
  });
  await page.waitForTimeout(160);
  await shot(page, testInfo, 'mite-head-blast.png');
});
