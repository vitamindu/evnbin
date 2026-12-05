import type { Page, TestInfo } from '@playwright/test';
import {
  type QaWindow,
  aimState,
  idleDummyWithSpot,
  openBattle,
  setSuperCharge,
  teleport,
  waitCameraSettled,
  waitForEvent,
} from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';
import type { FighterId } from '../src/data/fighters';

/**
 * 신규 파이터 TUNER·BASTION·SPARK의 렌더·UI 단계(docs/13 §6):
 * 목록 18명·카드·상세·역할 칩, 기본 공격·궁극기 이펙트(정지 화면 스크린샷), 조준 표시, 방패 오라·HUD 아이콘, 포탑 팀 링·체력 막대.
 * 이펙트가 0.2~0.5초라 느린 화면(swiftshader)에서는 조건이 참이 된 프레임에서 렌더 루프를 멈추고
 * (window.requestAnimationFrame 무력화) 그 장면을 찍는다. 정지는 되돌릴 수 없으므로 정지 장면은 테스트마다 하나다.
 */

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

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

/** 이펙트(NewFighterFx3) 수 */
const fx3 = (page: Page) => page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { nfx3: { active: number } }).nfx3.active);

async function standByDummy(page: Page) {
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
}

const playerEvent = (type: string) => `window.__qa.events.some((e) => e.type === '${type}' && e.unitId === window.__fgBattle.playerId)`;

test('목록 18명(6열 3줄) + 신규 3명 카드·상세·역할 칩(서포터/탱커/딜러 + 아이콘)', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fcard[data-fighter="spark"]')).toBeVisible();
  await expect(page.locator('.fcard')).toHaveCount(18);
  const grid = page.locator('.fighter-grid');
  const dims = await grid.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight }));
  expect(dims.sh).toBeGreaterThan(dims.ch);
  await shot(page, testInfo, 'list-top.png');
  for (const card of await page.locator('.fcard').all()) {
    await card.evaluate((c) => ((c.parentElement as HTMLElement).scrollTop = (c as HTMLElement).offsetTop - 16));
    const b = (await card.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1280);
    expect(b.y).toBeGreaterThanOrEqual(115);
    expect(b.y + b.height).toBeLessThanOrEqual(800);
    expect(b.width).toBeGreaterThanOrEqual(56);
  }
  await grid.evaluate((e) => (e.scrollTop = e.scrollHeight));
  await page.waitForTimeout(200);
  await shot(page, testInfo, 'list-bottom.png');
  const roles: [FighterId, string, string][] = [['tuner', 'TUNER', '서포터'], ['bastion', 'BASTION', '탱커'], ['spark', 'SPARK', '딜러']];
  for (const [id, name, role] of roles) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), `${id} portrait`).toBe(true);
    await expect(card.locator('.role-chip svg')).toHaveCount(1);
    await expect(card.locator('.role-chip')).toHaveText(role);
    await card.scrollIntoViewIfNeeded();
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    const over = await page.locator('.stat-bar').evaluateAll((bars) =>
      bars.map((b) => b.querySelector('i')!.getBoundingClientRect().right - b.getBoundingClientRect().right),
    );
    expect(over.length).toBeGreaterThan(0);
    for (const o of over) expect(o).toBeLessThanOrEqual(0.5);
    await expect(page.locator('.detail .role-chip')).toHaveText(role);
    await shot(page, testInfo, `detail-${id}.png`);
    await page.locator('.detail .btn-back').tap();
  }
});

test('TUNER 기본 공격: 앞쪽 부채꼴로 동심 호 3겹 음파', async ({ page }, testInfo) => {
  await openBattle(page, 'tuner');
  await shot(page, testInfo, 'tuner-idle.png');
  await standByDummy(page);
  await armFreeze(page, playerEvent('melee'), 1);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const ev = await waitForEvent(page, { type: 'melee', unitId: '$player' });
  expect(ev.spreadDeg).toBeGreaterThan(0);
  expect(await fx3(page)).toBeGreaterThanOrEqual(2);
  await shot(page, testInfo, 'tuner-q-wave.png');
});

test('TUNER 궁극기: 공명파 링 + 치유받는 아군(나) 위 초록 십자, 치유 숫자', async ({ page }, testInfo) => {
  await openBattle(page, 'tuner');
  await standByDummy(page);
  await page.evaluate(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    p.hp = Math.round(p.maxHp * 0.4);
  });
  await setSuperCharge(page, 1);
  await armFreeze(page, "window.__qa.events.some((e) => e.type === 'heal')", 4);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const pulse = await waitForEvent(page, { type: 'pulse', unitId: '$player' });
  expect(pulse.radius).toBeCloseTo(3.2, 2);
  const heal = await waitForEvent(page, { type: 'heal' });
  expect(heal.amount).toBeGreaterThan(0);
  expect(await fx3(page)).toBeGreaterThan(5);
  await shot(page, testInfo, 'tuner-r-resonance.png');
});

test('BASTION 기본 공격: 방패 3연타 충격 호(0.1초 간격)', async ({ page }, testInfo) => {
  await openBattle(page, 'bastion');
  await shot(page, testInfo, 'bastion-idle.png');
  await standByDummy(page);
  await armFreeze(page, "window.__qa.events.filter((e) => e.type === 'melee').length >= 3", 1);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  expect(await fx3(page)).toBeGreaterThan(3);
  await shot(page, testInfo, 'bastion-q-jabs.png');
});

test('BASTION 궁극기: 방패 상태 동안 육각 오라 + HUD 방패 아이콘, 끝나면 사라진다', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'bastion');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await expect(page.locator('.ub.is-me .ub-guard')).toBeHidden();
  await armFreeze(page, "window.__qa.events.some((e) => e.type === 'guard') && window.__fgBattle.sim.tick >= (window.__fgBattle.player.damageReduceUntilTick ?? 1e9) - 60", 4);
  await page.keyboard.press('e');
  await waitForEvent(page, { type: 'guard', unitId: '$player' });
  await waitFrozen(page);
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { units: Map<number, { model: { root: { children: { name: string; visible: boolean }[] } } }> };
    const aura = v.units.get(b.playerId)!.model.root.children.find((c) => c.name === 'guard-aura');
    return { has: !!aura, visible: aura?.visible, active: (b.player.damageReduceUntilTick ?? 0) > b.sim.tick };
  });
  expect(st.has).toBe(true);
  expect(st.visible).toBe(true);
  expect(st.active).toBe(true);
  await expect(page.locator('.ub.is-me .ub-guard')).toBeVisible();
  await shot(page, testInfo, 'bastion-r-aura.png');
});

test('BASTION 방패: 맞으면 오라가 번쩍이고 방패가 끝나면 HUD 아이콘이 꺼진다', async ({ page }) => {
  test.setTimeout(120_000);
  await openBattle(page, 'bastion');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await page.keyboard.press('e');
  await waitForEvent(page, { type: 'guard', unitId: '$player' });
  await expect(page.locator('.ub.is-me .ub-guard')).toBeVisible();
  // 방패 시간을 바로 끝낸다 → 아이콘이 꺼지고 오라가 숨는다
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.damageReduceUntilTick = b.sim.tick;
  });
  await expect(page.locator('.ub.is-me .ub-guard')).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const b = (window as QaWindow).__fgBattle!;
        const v = b.view as unknown as { units: Map<number, { model: { root: { children: { name: string; visible: boolean }[] } } }> };
        return v.units.get(b.playerId)!.model.root.children.find((c) => c.name === 'guard-aura')?.visible ?? false;
      }),
    )
    .toBe(false);
});

/** 과녁 3개를 목표 앞 가까이 모아 연쇄가 이어지게 한다 */
async function clusterDummies(page: Page) {
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const me = b.player;
    const ds = b.sim.units.filter((u) => u.type === 'dummy');
    ds.forEach((d, i) => {
      if (d.type !== 'dummy') return;
      d.behavior = 'idle';
      const a = (i - 1) * 0.5;
      d.pos = { x: me.pos.x + 3.2 + Math.abs(i - 1) * 0.3, y: me.pos.y + Math.sin(a) * 3.0 };
      d.spawn = { ...d.pos };
    });
  });
  await page.waitForTimeout(200);
}

test('SPARK 기본 공격: 전기 구슬 탄 + 연쇄 번개 줄기', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'spark');
  await shot(page, testInfo, 'spark-idle.png');
  await standByDummy(page);
  await clusterDummies(page);
  // 구슬이 날아가는 모습
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueAttack({ x: 1, y: 0 });
  });
  await waitForEvent(page, { type: 'arc' });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueAttack({ x: 1, y: 0 });
  });
  await armFreeze(page, "window.__qa.events.filter((e) => e.type === 'arc').length >= 2", 1);
  await waitFrozen(page);
  const arcs = await page.evaluate(() => (window as QaWindow).__qa!.events.filter((e) => e.type === 'arc').length);
  expect(arcs).toBeGreaterThanOrEqual(2);
  expect(await fx3(page)).toBeGreaterThanOrEqual(2);
  await shot(page, testInfo, 'spark-q-arc.png');
});

test('SPARK 기본 공격: 날아가는 전기 구슬(탄 색 = 팀 색)', async ({ page }, testInfo) => {
  await openBattle(page, 'spark');
  await standByDummy(page);
  const has = 'window.__fgBattle.sim.projectiles.some((p) => p.ownerId === window.__fgBattle.playerId)';
  await page.evaluate((src) => {
    const sim = (window as QaWindow).__fgBattle!.sim as unknown as { step: (i: unknown) => unknown[] };
    const prev = sim.step;
    const pred = new Function(`return ${src}`) as () => boolean;
    let seen = -1;
    sim.step = function (this: unknown, inputs: unknown) {
      if (seen >= 3) return [];
      const ev = prev.call(this, inputs);
      if (seen < 0 && pred()) seen = 0;
      else if (seen >= 0) seen++;
      return ev;
    };
  }, has);
  await armFreeze(page, has, 6);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const orbs = await page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { orb?: { color: string } }> };
    return [...v.shots.values()].filter((s) => s.orb).map((s) => s.orb!.color);
  });
  expect(orbs).toHaveLength(1);
  expect(orbs[0]).toBe('#1e63f0'); // 내 탄은 파랑
  await shot(page, testInfo, 'spark-q-orb.png');
});

test('SPARK 궁극기: 포탑이 땅에서 조립되고 팀 링 + 머리 위 체력 막대 "포탑"', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'spark');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await armFreeze(page, "window.__qa.events.some((e) => e.type === 'turret') && window.__fgBattle.sim.units.some((u) => u.type === 'dummy' && u.ownerId !== undefined)", 5);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const ev = await waitForEvent(page, { type: 'turret', unitId: '$player' });
  expect(await fx3(page)).toBeGreaterThan(2);
  const info = await page.evaluate((id) => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { units: Map<number, { model: { root: { children: { geometry?: { type: string } }[] } } }> };
    const t = v.units.get(id)!;
    return { rings: t.model.root.children.filter((c) => c.geometry?.type === 'RingGeometry').length };
  }, ev.turretId);
  expect(info.rings).toBe(1); // 발밑 팀 링
  await expect(page.locator('.ub.is-dummy.is-ally', { hasText: '포탑' }).locator('.ub-name')).toHaveText('포탑');
  await shot(page, testInfo, 'spark-r-sentry.png');
});

test('SPARK 포탑: 적 포탑이면 막대·링이 빨강, 연습장 turret 더미는 기존 모습(이름 없음)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'spark');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const sim = b.sim as unknown as { step: (i: unknown) => unknown[] };
    const orig = sim.step;
    sim.step = function (this: unknown, inputs: unknown) {
      const ev = orig.call(this, inputs);
      for (const u of b.sim.units) if (u.type === 'dummy' && u.ownerId !== undefined) u.team = b.player.team === 0 ? 1 : 0;
      return ev;
    };
  });
  await page.keyboard.press('e');
  await waitForEvent(page, { type: 'turret', unitId: '$player' });
  const bar = page.locator('.ub.is-dummy.is-enemy', { hasText: '포탑' });
  await expect(bar.locator('.ub-bar')).toBeVisible();
  expect(await bar.locator('.ub-fill').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('255, 90, 90');
  // 연습장 turret 더미(ownerId 없음)는 이름표가 '포탑'이 아니다
  const plain = await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.units.filter((u) => u.type === 'dummy' && u.behavior === 'turret' && u.ownerId === undefined).length);
  expect(plain).toBeGreaterThan(0);
  await expect(page.locator('.ub-name', { hasText: '포탑' })).toHaveCount(1);
  await page.waitForTimeout(600);
  await shot(page, testInfo, 'sentry-bar-enemy.png');
});

/** 조준 표시: setAim으로 모양을 띄우고 찍은 뒤, 모양 종류(userData.kind)를 돌려준다 */
async function aimShot(page: Page, testInfo: TestInfo, id: FighterId, which: 'attack' | 'super', vec: { x: number; y: number }, name: string) {
  await expect
    .poll(
      async () => {
        await page.evaluate(
          ([w, v]) => {
            const b = (window as QaWindow).__fgBattle!;
            b.view.setAim({ unitId: b.playerId, which: w as 'attack' | 'super', aim: v as { x: number; y: number } });
          },
          [which, vec] as const,
        );
        await page.waitForTimeout(250);
        return (await aimState(page)).shapes.filter((k) => k.startsWith(`${id}|${which}`)).length;
      },
      { message: `${id} ${which} aim shape`, timeout: 10_000 },
    )
    .toBe(1);
  await shot(page, testInfo, name);
  const kind = await page.evaluate(
    ([i, w]) => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { aimShapes: Map<string, { userData: { kind: string; range: number } }> };
      const e = [...v.aimShapes.entries()].find(([k]) => k.startsWith(`${i}|${w}`))![1];
      return `${e.userData.kind}:${e.userData.range}`;
    },
    [id, which],
  );
  await page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));
  return kind;
}

test('조준 표시 TUNER: 부채꼴(음파), 공명파 원', async ({ page }, testInfo) => {
  await openBattle(page, 'tuner');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'tuner', 'attack', { x: 1, y: 0 }, 'aim-tuner-attack.png')).toBe('melee:3.4');
  expect(await aimShot(page, testInfo, 'tuner', 'super', { x: 1, y: 0 }, 'aim-tuner-super.png')).toBe('pulse:3.2');
});

test('조준 표시 BASTION: 부채꼴 1.9, 돌진 직선(폭 1.0)', async ({ page }, testInfo) => {
  await openBattle(page, 'bastion');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'bastion', 'attack', { x: 1, y: 0 }, 'aim-bastion-attack.png')).toBe('melee:1.9');
  expect(await aimShot(page, testInfo, 'bastion', 'super', { x: 1, y: 0 }, 'aim-bastion-super.png')).toBe('dash:5');
});

test('조준 표시 SPARK: 직선 5.4, 포탑 위치 원 + 사거리 링', async ({ page }, testInfo) => {
  await openBattle(page, 'spark');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'spark', 'attack', { x: 1, y: 0 }, 'aim-spark-attack.png')).toBe('burst:5.4');
  expect(await aimShot(page, testInfo, 'spark', 'super', { x: 1, y: 0 }, 'aim-spark-super.png')).toBe('turret:5.2');
});

test('SPARK 연쇄 번개 줄기: 두 점 사이 지그재그(흰 코어 + 팀 색), 같은 틱 정지 화면', async ({ page }, testInfo) => {
  await openBattle(page, 'spark');
  await standByDummy(page);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { nfx3: { lightning: (a: unknown, c: unknown, col: string) => void; frame: (dt: number, t: number) => void } };
    // 느린 화면에서 프레임 하나가 0.2초를 넘기면 번개가 한 프레임도 안 보이고 끝나므로 dt를 줄여 먹인다
    const orig = v.nfx3.frame.bind(v.nfx3);
    v.nfx3.frame = (dt, t) => orig(Math.min(dt, 0.03), t);
    const p = b.player.pos;
    v.nfx3.lightning({ x: p.x + 1.5, y: p.y }, { x: p.x + 3.6, y: p.y + 1.2 }, '#1e63f0');
    v.nfx3.lightning({ x: p.x + 3.6, y: p.y + 1.2 }, { x: p.x + 4.2, y: p.y - 1.0 }, '#e01b2b');
  });
  await armFreeze(page, 'true', 1);
  await waitFrozen(page);
  expect(await fx3(page)).toBeGreaterThan(4);
  await shot(page, testInfo, 'spark-lightning.png');
});
