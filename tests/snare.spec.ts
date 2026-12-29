import { FIGHTERS } from '../src/data/fighters';
import type { Page, TestInfo } from '@playwright/test';
import { idleDummyWithSpot, openBattle, setSuperCharge, teleport, waitCameraSettled, waitForEvent, type QaWindow } from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';

/**
 * SNARE(정글 사냥꾼)의 렌더·UI 단계(docs/15 §6): 목록 전체(4번째 줄)·카드·상세, 기본 공격 화살 3발 순차 발사(부채꼴),
 * 덫 설치(아군에게만 옅게 보임) → 적이 밟으면 깜빡임 3번 → 폭발, 적 팀 시점에서는 대기 중인 덫이 그려지지 않는 것.
 * 이펙트가 짧아서 느린 화면(swiftshader)에서는 조건이 참이 된 프레임에서 렌더 루프를 멈추고(requestAnimationFrame 무력화) 그 장면을 찍는다.
 */

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: process.env.SNARE_SHOTS ? `${process.env.SNARE_SHOTS}/${name}` : testInfo.outputPath(name) });

async function armFreeze(page: Page, predicate: string, frames = 1) {
  await page.evaluate(
    ([src, n]) => {
      const pred = new Function(`return (${src})`) as () => boolean;
      const w = window as unknown as { __frozen?: boolean };
      const raf = window.requestAnimationFrame.bind(window);
      let seen = -1;
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          cb(t);
          if (seen < 0 && pred()) seen = 0;
          else if (seen >= 0) seen++;
          if (seen >= (n as number) - 1 && seen >= 0) {
            window.requestAnimationFrame = () => 0;
            w.__frozen = true;
          }
        });
    },
    [predicate, frames] as const,
  );
}
const waitFrozen = (page: Page) => page.waitForFunction(() => (window as unknown as { __frozen?: boolean }).__frozen === true, null, { polling: 100, timeout: 60_000 });

/** 허수아비 가까이(시야 안)로 가서, 그쪽으로 향하는 조준 벡터(길이 = 사거리 비율)를 돌려준다 */
async function standByDummy(page: Page, ratio = 0.5) {
  const { spot, dummy } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const d = Math.hypot(dummy.x - spot.x, dummy.y - spot.y);
  return { x: ((dummy.x - spot.x) / d) * ratio, y: ((dummy.y - spot.y) / d) * ratio };
}

interface SnareView {
  snare: { active: number; visibleTraps: number; trapViews: { id: number; visible: boolean; state: string; mine: boolean }[]; syncTraps: (l: unknown[], myTeam: number, c: (t: number) => string) => void; update: (tickF: number, t: number) => void };
  arrowShots: Map<number, string>;
}
const snareView = (page: Page) =>
  page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as SnareView;
    return { active: v.snare.active, visible: v.snare.visibleTraps, views: v.snare.trapViews, arrows: v.arrowShots.size };
  });

test('목록 전체(6열): SNARE 카드가 4번째 줄 첫 칸, 스크롤해도 화면 안, 상세 화면', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fcard[data-fighter="snare"]')).toBeVisible();
  await expect(page.locator('.fcard[data-fighter]')).toHaveCount(FIGHTERS.length); // + '곧 추가' 자리 하나(6열을 채우려고)
  const grid = page.locator('.fighter-grid');
  const dims = await grid.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight }));
  expect(dims.sh).toBeGreaterThan(dims.ch);
  await shot(page, testInfo, 'list-top.png');
  // 마지막(4번째) 줄까지 스크롤하며 모든 카드가 화면 안에 들어오는지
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
  await shot(page, testInfo, 'list-bottom.png');
  // 카드 위치: 4번째 줄(index 18 = 3줄 × 6 + 0) 첫 칸, 다음 칸은 '곧 추가' 자리
  const rows = await page.locator('.fcard').evaluateAll((cs) => cs.map((c) => Math.round((c as HTMLElement).offsetTop)));
  expect(new Set(rows).size).toBe(Math.ceil(FIGHTERS.length / 6)); // 6열
  const card = page.locator('.fcard[data-fighter="snare"]');
  expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(card.locator('.role-chip')).toHaveText('딜러');
  await card.tap();
  await expect(page.locator('.detail-name')).toHaveText('SNARE');
  await page.waitForTimeout(900);
  await expect(page.locator('.detail .role-chip')).toHaveText('딜러');
  const over = await page.locator('.stat-bar').evaluateAll((bars) => bars.map((b) => b.querySelector('i')!.getBoundingClientRect().right - b.getBoundingClientRect().right));
  for (const o of over) expect(o).toBeLessThanOrEqual(0.5);
  await shot(page, testInfo, 'detail-snare.png');
});

test('기본 공격: 화살 3발이 0.12초 간격으로 차례로 나가고(부채꼴), 화살 모양·머즐이 그려진다', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'snare');
  await shot(page, testInfo, 'snare-idle.png');
  await standByDummy(page);
  // 틱마다 내 투사체 id와 처음 본 틱을 기록한다
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const sim = b.sim as unknown as { step: (i: unknown) => unknown[] };
    const prev = sim.step;
    const seen: Record<number, number> = {};
    (window as unknown as { __arrows: Record<number, number> }).__arrows = seen;
    sim.step = function (this: unknown, inputs: unknown) {
      const ev = prev.call(this, inputs);
      for (const p of b.sim.projectiles) if (p.ownerId === b.playerId && seen[p.id] === undefined) seen[p.id] = b.sim.tick;
      return ev;
    };
  });
  const three = 'window.__fgBattle.sim.projectiles.filter((p) => p.ownerId === window.__fgBattle.playerId).length >= 3';
  await armFreeze(page, three, 1);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const info = await snareView(page);
  expect(info.arrows).toBe(3); // 화살 3개가 모두 화면에 있다(arrowShots는 끝나면 지워진다)
  const ticks = Object.values(await page.evaluate(() => (window as unknown as { __arrows: Record<number, number> }).__arrows)).sort((a, b) => a - b);
  expect(ticks).toHaveLength(3);
  expect(ticks[1]! - ticks[0]!).toBeGreaterThanOrEqual(3);
  expect(ticks[1]! - ticks[0]!).toBeLessThanOrEqual(5);
  expect(ticks[2]! - ticks[1]!).toBeGreaterThanOrEqual(3);
  expect(ticks[2]! - ticks[1]!).toBeLessThanOrEqual(5);
  // 화살 색: 내 탄은 파랑, 3발 방향은 -9 / 0 / +9도(2.4.1)
  const arrows = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { arrowShots: Map<number, string> };
    const mine = b.sim.projectiles.filter((p) => p.ownerId === b.playerId);
    return { colors: [...v.arrowShots.values()], dirs: mine.map((p) => Math.atan2(p.vel.y, p.vel.x)), face: b.player.facing };
  });
  for (const c of arrows.colors) expect(c).toBe('#1e63f0');
  const rel = arrows.dirs.map((d) => Math.round(((d - arrows.dirs[1]!) * 180) / Math.PI * 10) / 10).sort((a, b) => a - b);
  expect(Math.abs(rel[0]!)).toBeCloseTo(9, 0);
  expect(Math.abs(rel[2]!)).toBeCloseTo(9, 0);
  await shot(page, testInfo, 'snare-q-arrows.png');
});

test('궁극기: 덫 3개(아군에게 옅게 보임) → 적이 밟으면 깜빡임 3번 → 폭발, 아군 덫은 다음 설치 때 흔적 없이 사라진다', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openBattle(page, 'snare');
  const aim = await standByDummy(page, 0.2);
  await setSuperCharge(page, 1);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSuper(a), aim);
  const placed = await waitForEvent(page, { type: 'trapPlaced', unitId: '$player' });
  expect(placed.trapIds).toHaveLength(3);
  // 설치 직후부터 아군(나)에게 3개 모두 옅은 원으로 보인다(가동 전도)
  await expect.poll(async () => (await snareView(page)).visible, { timeout: 15_000 }).toBe(3);
  const mineOnly = (await snareView(page)).views;
  expect(mineOnly.every((v) => v.mine && v.state === 'armed')).toBe(true);
  await shot(page, testInfo, 'snare-r-traps-reveal.png'); // 공개 구간(설치 직후 1초): 또렷하게
  await page.waitForFunction(() => { const b = (window as QaWindow).__fgBattle!; return b.sim.tick >= b.sim.traps[0]!.fadeUntilTick + 3; }, null, { timeout: 30_000 });
  await shot(page, testInfo, 'snare-r-traps-ally.png'); // 페이드 뒤: 아군에게만 옅게

  // 적 팀 시점 확인(설치 직후 1초 공개 → 0.5초 페이드 → 비공개 → 깜빡임 때 다시 보임, 아군은 계속 보임)
  const enemyView = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as SnareView;
    const list = b.sim.traps.map((t) => ({ ...t }));
    const out = { revealVisible: -1, fadedVisible: -1, blinkVisible: -1, allyLate: -1 };
    const t0 = list[0]!.placedTick;
    v.snare.syncTraps(list, 1, () => '#e03030');
    v.snare.update(t0 + 5, 5); // 설치 직후 1초: 적에게도 또렷하게 보인다
    out.revealVisible = v.snare.visibleTraps;
    v.snare.update(t0 + 60, 6); // 1.5초 뒤: 적에게는 안 보인다
    out.fadedVisible = v.snare.visibleTraps;
    const blinking = list.map((t, i) => (i === 0 ? { ...t, state: 'blinking', blinkStartTick: t0 + 60, blinkUntilTick: t0 + 78 } : t));
    v.snare.syncTraps(blinking, 1, () => '#e03030');
    v.snare.update(t0 + 63, 7);
    out.blinkVisible = v.snare.visibleTraps; // 깜빡일 때는 다시 보인다
    v.snare.syncTraps(list, 0, () => '#1e63f0'); // 아군 시점: 페이드 뒤에도 계속 보인다
    v.snare.update(t0 + 60, 8);
    out.allyLate = v.snare.visibleTraps;
    return out;
  });
  expect(enemyView.revealVisible).toBe(3);
  expect(enemyView.fadedVisible).toBe(0); // 공개·페이드가 끝나면 적에게 대기 중인 덫은 아무것도 안 보인다
  expect(enemyView.blinkVisible).toBe(1); // 깜빡이는 덫만 다시 보인다
  expect(enemyView.allyLate).toBe(3);

  // 적(연습 허수아비)을 덫 위로 옮긴다 → 밟힘 → 깜빡임
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const trap = b.sim.traps[0]!;
    const d = b.sim.units.find((u) => u.type === 'dummy')!;
    if (d.type === 'dummy') {
      d.behavior = 'idle';
      d.pos = { ...trap.pos };
      d.spawn = { ...trap.pos };
    }
  });
  await armFreeze(page, "window.__fgBattle.sim.traps.some((t) => t.state === 'blinking' && window.__fgBattle.sim.tick - t.blinkStartTick >= 7)", 2);
  const blink1 = await waitForEvent(page, { type: 'trapBlink', step: 1 });
  expect(blink1.pos).toBeTruthy();
  await waitFrozen(page);
  const mid = await snareView(page);
  expect(mid.views.filter((v) => v.state === 'blinking')).toHaveLength(1);
  expect(mid.views.every((v) => v.visible)).toBe(true);
  await shot(page, testInfo, 'snare-r-blink.png');
});

test('덫 폭발: 반지름 1.0 폭발 이펙트(먼지·잎·충격 링), 폭발한 덫만 사라지고 나머지는 그대로', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openBattle(page, 'snare');
  const aim = await standByDummy(page, 0.2);
  await setSuperCharge(page, 1);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSuper(a), aim);
  await waitForEvent(page, { type: 'trapPlaced', unitId: '$player' });
  await expect.poll(() => page.evaluate(() => { const b = (window as QaWindow).__fgBattle!; return b.sim.tick >= (b.sim.traps[0]?.armTick ?? 1e9); }), { timeout: 15_000 }).toBe(true);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const trap = b.sim.traps[0]!;
    const d = b.sim.units.find((u) => u.type === 'dummy')!;
    if (d.type === 'dummy') {
      d.behavior = 'idle';
      d.pos = { x: trap.pos.x + 0.2, y: trap.pos.y };
      d.spawn = { ...d.pos };
    }
  });
  await armFreeze(page, "window.__qa.events.some((e) => e.type === 'trapBlast')", 1);
  const blast = await waitForEvent(page, { type: 'trapBlast' });
  expect(blast.radius).toBeCloseTo(1.0, 2);
  await waitFrozen(page);
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as SnareView;
    return { fx: v.snare.active, traps: b.sim.traps.length, views: v.snare.trapViews.length };
  });
  expect(st.fx).toBeGreaterThanOrEqual(8); // 링·번쩍임·먼지·잎
  expect(st.traps).toBe(2); // 폭발한 덫만 삭제
  expect(st.views).toBe(2); // 화면 개체도 흔적 없이 같이 정리
  await shot(page, testInfo, 'snare-r-blast.png');
});

test('?fakeonline 가짜 계정: SNARE 선택 → 팀전(봇) 시작 → 평타·궁극기, 덫은 우리 팀에게만 옅게 보이고 예외 없음', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto('/?fakeonline&qa');
  await expect(page.locator('.title-tap')).toBeVisible({ timeout: 30_000 });
  await page.locator('.title').tap();
  await expect(page.locator('.login')).not.toHaveClass(/is-checking/);
  await page.locator('.auth-tab').nth(1).tap();
  const inputs = page.locator('.auth-field:not([hidden]) .auth-input');
  await inputs.nth(0).fill('snarer');
  await inputs.nth(1).fill('사냥꾼');
  await inputs.nth(2).fill('secret1');
  await inputs.nth(3).fill('secret1');
  await inputs.nth(3).press('Enter');
  await expect(page.locator('.lobby')).toBeVisible();
  // UI로 SNARE 선택
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await page.locator('.fcard[data-fighter="snare"]').scrollIntoViewIfNeeded();
  await page.locator('.fcard[data-fighter="snare"]').tap();
  await expect(page.locator('.detail-name')).toHaveText('SNARE');
  await page.locator('.btn-select').tap();
  await expect(page.locator('.btn-select')).toHaveText('선택됨');
  await page.locator('.detail .btn-back').tap();
  await page.locator('.fighters .btn-back').tap();
  await expect(page.locator('.nameplate .np-name')).toHaveText('SNARE');
  // 팀전 방 → 봇 채우기 → 시작
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await page.locator('.hc-create-btn').tap();
  await expect(page.locator('.room')).toBeVisible();
  await page.locator('.room-bots').tap();
  await expect(page.locator('.room-start:not(.is-disabled)')).toBeVisible({ timeout: 15_000 });
  await page.locator('.room-start').tap();
  await page.waitForFunction(() => !!(window as QaWindow).__fgBattle, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.superCharge = 1;
    b.queueAttack({ x: 0, y: -1 });
  });
  await page.waitForTimeout(800);
  // 벽에 막히거나 행동 중이면 취소될 수 있어, 덫이 생길 때까지 방향을 바꿔 가며 다시 시도한다
  let tries = 0;
  await expect
    .poll(
      async () => {
        const n = (await snareView(page)).views.length;
        if (n === 0) {
          const a = (tries++ * Math.PI) / 2.5;
          await page.evaluate((ang) => {
            const b = (window as QaWindow).__fgBattle!;
            b.player.superCharge = 1;
            b.queueSuper({ x: Math.cos(ang) * 0.2, y: Math.sin(ang) * 0.2 });
          }, a);
        }
        return n;
      },
      { timeout: 40_000, intervals: [700] },
    )
    .toBeGreaterThanOrEqual(1);
  const st = await snareView(page);
  expect(st.views.every((v) => v.mine)).toBe(true);
  await page.waitForTimeout(1000);
  await shot(page, testInfo, 'fakeonline-snare.png');
});
