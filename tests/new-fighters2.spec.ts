import type { Page, TestInfo } from '@playwright/test';
import {
  type QaWindow,
  aimState,
  Fingers,
  eventMark,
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
 * 신규 파이터 TOTEM·ORBIT·ALEMBIC의 렌더·UI 단계(docs/13 §5):
 * 카드·상세 초상화, 기본 공격·궁극기 이펙트(정지 화면 스크린샷), 조준 표시, 골렘 체력 막대.
 * 이펙트가 0.2~0.5초라 느린 화면(swiftshader)에서는 조건이 참이 된 프레임에서 렌더 루프를 멈추고
 * (window.requestAnimationFrame 무력화) 그 장면을 찍는다. 정지는 되돌릴 수 없으므로 정지 장면은 테스트마다 하나다.
 */

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

/** 조건(페이지 안에서 평가)이 처음 참이 된 뒤 `frames`번째 프레임에서 렌더 루프를 멈춘다 */
async function armFreeze(page: Page, predicate: () => boolean, frames = 1) {
  await page.evaluate(
    ([src, n]) => {
      const pred = new Function(`return (${src})()`) as () => boolean;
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
    [predicate.toString(), frames] as const,
  );
}
/** 조건이 처음 참이 된 틱부터 `extra`틱 뒤에 sim.step이 아무것도 하지 않는다(렌더는 계속된다) */
async function pauseSimWhen(page: Page, predicate: () => boolean, extra: number) {
  await page.evaluate(
    ([src, n]) => {
      const pred = new Function(`return (${src})()`) as () => boolean;
      const sim = (window as unknown as { __fgBattle: { sim: { step: (i: unknown) => unknown[] } } }).__fgBattle.sim;
      const prev = sim.step;
      let seen = -1;
      sim.step = function (this: unknown, inputs: unknown) {
        if (seen >= (n as number)) return [];
        const ev = prev.call(this, inputs);
        if (seen < 0 && pred()) seen = 0;
        else if (seen >= 0) seen++;
        return ev;
      };
    },
    [predicate.toString(), extra] as const,
  );
}
const waitFrozen = (page: Page) => page.waitForFunction(() => (window as unknown as { __frozen?: boolean }).__frozen === true, null, { polling: 100, timeout: 60_000 });

/** 눈앞의 이펙트 수(BattleView 내부 목록). 정지 화면에 이펙트가 실제로 떠 있는지 확인한다 */
const fxCount = (page: Page) =>
  page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { nfx: { effects: unknown[] }; effects: unknown[] };
    return v.nfx.effects.length;
  });

/** 가까운 가만히 선 과녁 앞으로 가서 카메라가 자리 잡을 때까지 기다린다 */
async function standByDummy(page: Page) {
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
}

const playerEvent = (type: string) => `(() => { const w = window; return w.__qa.events.some((e) => e.type === '${type}' && e.unitId === w.__fgBattle.playerId); })`;

test('목록 6열 3줄 세로 스크롤 + 신규 3명 카드·상세·역할 칩', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fcard[data-fighter="alembic"]')).toBeVisible();
  // 헤더·보유 수는 고정, 목록만 스크롤된다
  const grid = page.locator('.fighter-grid');
  const dims = await grid.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight }));
  expect(dims.sh).toBeGreaterThan(dims.ch);
  await shot(page, testInfo, 'list-top.png');
  const hdrBefore = (await page.locator('.hdr').boundingBox())!.y;
  // 터치 팬(드래그)으로 목록이 움직인다
  const box = (await grid.boundingBox())!;
  const fingers = await Fingers.create(page);
  await fingers.down(0, box.x + 640, 650);
  await fingers.move(0, box.x + 640, 300, 12);
  await fingers.up(0);
  await fingers.dispose();
  await expect.poll(() => grid.evaluate((e) => e.scrollTop)).toBeGreaterThan(50);
  expect((await page.locator('.hdr').boundingBox())!.y).toBe(hdrBefore);
  // 모든 카드(곧 추가 포함)는 스크롤하면 화면 안(헤더 아래)에 들어오고 손가락 대상 크기를 지킨다
  for (const card of await page.locator('.fcard').all()) {
    // 이 카드가 목록 맨 위에 오도록 스크롤한다(마지막 줄은 끝까지 밀린 자리에서 멈춘다)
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
  // 초상화 이미지가 실제로 그려졌다 + 역할 칩 아이콘(SVG)
  for (const id of ['totem', 'orbit', 'alembic']) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    expect(await card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), `${id} portrait`).toBe(true);
    await expect(card.locator('.role-chip svg')).toHaveCount(1);
  }
  await expect(page.locator('.fcard[data-fighter="totem"] .role-chip')).toHaveText('딜러');
  await expect(page.locator('.fcard[data-fighter="orbit"] .role-chip')).toHaveText('딜러');
  await expect(page.locator('.fcard[data-fighter="alembic"] .role-chip')).toHaveText('딜러');
  // 상세: 능력치 막대가 칸을 넘치지 않는다(신규 파이터가 기준값을 넘어도 막대가 넘치지 않는다)
  for (const [id, name] of [['totem', 'TOTEM'], ['orbit', 'ORBIT'], ['alembic', 'ALEMBIC']] as const) {
    const card = page.locator(`.fcard[data-fighter="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    await card.tap();
    await expect(page.locator('.detail-name')).toHaveText(name);
    await page.waitForTimeout(900);
    const over = await page.locator('.stat-bar').evaluateAll((bars) =>
      bars.map((b) => {
        const f = b.querySelector('i')!.getBoundingClientRect();
        const r = b.getBoundingClientRect();
        return f.right - r.right;
      }),
    );
    for (const o of over) expect(o).toBeLessThanOrEqual(0.5);
    await shot(page, testInfo, `detail-${id}.png`);
    await page.locator('.detail .btn-back').tap();
  }
});

/** 장면 안의 보이는 로켓(userData.flame을 가진 개체) 수와 공중에 뜬 수 */
const rocketsInScene = (page: Page) =>
  page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { scene: { traverse: (f: (o: { userData: Record<string, unknown>; visible: boolean; position: { y: number } }) => void) => void } };
    let visible = 0;
    let airborne = 0;
    v.scene.traverse((o) => {
      if (!o.userData.flame || !o.visible) return;
      visible++;
      if (o.position.y > 0.7) airborne++;
    });
    return { visible, airborne };
  });

test('TOTEM 기본 공격: 앞으로 곧게 뻗는 이끼 충격파(긴 띠, 일직선 관통 탄)', async ({ page }, testInfo) => {
  await openBattle(page, 'totem');
  await shot(page, testInfo, 'totem-idle.png');
  await standByDummy(page);
  // 충격파가 뜬 틱부터 4틱 뒤 시뮬레이션을 세워(날아가는 충격파가 허공에 멈춘다) 띠가 길게 늘어난 장면을 찍는다
  const hasWave = 'window.__fgBattle.sim.projectiles.some((p) => p.ownerId === window.__fgBattle.playerId)';
  await pauseSimWhen(page, new Function(`return ${hasWave}`) as () => boolean, 3);
  await armFreeze(page, new Function(`return ${hasWave}`) as () => boolean, 4);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const wave = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { shots: Map<number, { moss?: unknown; obj: { visible: boolean; scale: { x: number } } }>; nfx: { effects: unknown[] } };
    const p = b.sim.projectiles.find((x) => x.ownerId === b.playerId)!;
    return { moss: [...v.shots.values()].filter((s) => s.moss).length, pierce: p.pierce, radius: p.radius, speed: Math.hypot(p.vel.x, p.vel.y), fx: v.nfx.effects.length };
  });
  expect(wave.moss).toBe(1);
  expect(wave.pierce).toBe(true);
  expect(wave.radius).toBeCloseTo(0.5, 2); // 맞히는 폭 1.0
  expect(wave.speed).toBeCloseTo(12, 1);
  await shot(page, testInfo, 'totem-q-wave.png');
});

test('TOTEM 궁극기: 골렘이 땅에서 솟는다(소환 이펙트)', async ({ page }, testInfo) => {
  await openBattle(page, 'totem');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await armFreeze(page, new Function(`return ${playerEvent('summon')}()`) as () => boolean, 3);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const summon = await waitForEvent(page, { type: 'summon', unitId: '$player' });
  expect(summon.replaced).toBe(false);
  expect(await fxCount(page)).toBeGreaterThan(3);
  await shot(page, testInfo, 'totem-r-summon.png');
});

test('골렘: 내리치기 충격 링, 머리 위 체력 막대(이름표 골렘, 아군 초록)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'totem');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await page.keyboard.press('e');
  const summon = await waitForEvent(page, { type: 'summon', unitId: '$player' });
  // 체력 막대: 골렘 머리 위, 이름 '골렘', 소환자와 같은 팀이라 아군 색
  const bar = page.locator('.ub.is-dummy.is-ally');
  await expect(bar.locator('.ub-bar')).toBeVisible();
  await expect(bar.locator('.ub-name')).toHaveText('골렘');
  await expect(bar.locator('.ub-num')).toHaveText('2400');
  const golemPos = await page.evaluate((id) => {
    const b = (window as QaWindow).__fgBattle!;
    const g = b.sim.getUnit(id)!;
    return { x: g.pos.x, y: g.pos.y };
  }, summon.golemId);
  const barBox = (await bar.locator('.ub-bar').boundingBox())!;
  const foot = await page.evaluate((p) => (window as QaWindow).__fgBattle!.view.toDesign(p, 0), golemPos);
  expect(barBox.y + barBox.height).toBeLessThan(foot.y - 40); // 골렘의 키 위에 떠 있다
  await shot(page, testInfo, 'golem-bar-ally.png');
  // 골렘이 과녁을 내리치는 순간 정지
  await armFreeze(page, new Function(`return window.__qa.events.some((e) => e.type === 'melee' && e.unitId === ${summon.golemId})`) as () => boolean, 2);
  await waitFrozen(page);
  expect(await fxCount(page)).toBeGreaterThan(0);
  await shot(page, testInfo, 'golem-slam.png');
});

test('골렘이 적 팀이면 체력 막대·이름표가 적 색, 발밑 링이 빨강', async ({ page }, testInfo) => {
  await openBattle(page, 'totem');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  // 적 TOTEM의 골렘인 것처럼: 골렘이 생기는 틱에 바로 상대 팀으로 바꾼다(막대는 처음 볼 때 팀을 정한다)
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const sim = b.sim as unknown as { step: (i: unknown) => unknown[] };
    const orig = sim.step;
    sim.step = function (this: unknown, inputs: unknown) {
      const ev = orig.call(this, inputs);
      for (const u of b.sim.units) if (u.type === 'dummy' && u.behavior === 'golem') u.team = b.player.team === 0 ? 1 : 0;
      return ev;
    };
  });
  await page.keyboard.press('e');
  await waitForEvent(page, { type: 'summon', unitId: '$player' });
  // 더미 과녁(적 막대)도 같은 클래스라 이름이 '골렘'인 것만 고른다
  const bar = page.locator('.ub.is-dummy.is-enemy', { hasText: '골렘' });
  await expect(bar.locator('.ub-bar')).toBeVisible();
  await expect(page.locator('.ub.is-dummy.is-ally')).toHaveCount(0);
  const name = await bar.locator('.ub-name').evaluate((e) => getComputedStyle(e).color);
  expect(name).toBe('rgb(255, 155, 155)'); // 적 이름 색(#ff9b9b)
  const fill = await bar.locator('.ub-fill').evaluate((e) => getComputedStyle(e).backgroundImage);
  expect(fill).toContain('255, 90, 90'); // 적 체력 막대 그라데이션(#ff5a5a)
  await page.waitForTimeout(600);
  await shot(page, testInfo, 'golem-bar-enemy.png');
});

test('ORBIT 기본 공격: 로켓 탄 + 연기 꼬리, 탄창 3칸', async ({ page }, testInfo) => {
  await openBattle(page, 'orbit');
  await expect(page.locator('.ub.is-me .ub-ammo > i')).toHaveCount(3);
  await shot(page, testInfo, 'orbit-idle.png');
  await standByDummy(page);
  // 로켓이 뜬 틱부터 3틱 뒤 시뮬레이션을 세워(날아가는 로켓이 허공에 멈춘다) 연기 꼬리가 사라지기 전에 렌더를 멈춘다
  const hasRocket = 'window.__fgBattle.sim.projectiles.some((p) => p.ownerId === window.__fgBattle.playerId)';
  await pauseSimWhen(page, new Function(`return ${hasRocket}`) as () => boolean, 3);
  await armFreeze(page, new Function(`return ${hasRocket}`) as () => boolean, 5);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const rocket = await page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { rocket?: unknown; obj: { visible: boolean } }>; nfx: { effects: unknown[] } };
    return { rockets: [...v.shots.values()].filter((s) => s.rocket).length, smoke: v.nfx.effects.length };
  });
  expect(rocket.rockets).toBeGreaterThanOrEqual(1);
  expect(rocket.smoke).toBeGreaterThan(0);
  // 몸통은 길쭉한 직육면체(BoxGeometry)다
  const body = await page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { rocket?: unknown; obj: { children: { geometry?: { type: string } }[] } }> };
    const s = [...v.shots.values()].find((x) => x.rocket)!;
    return s.obj.children.map((c) => c.geometry?.type);
  });
  expect(body).toContain('BoxGeometry');
  await shot(page, testInfo, 'orbit-q-rocket.png');
});

test('ORBIT 기본 공격: 로켓이 터진 자리에 불타는 원형 구역(Zone.fire)이 화면에 나온다', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'orbit');
  await standByDummy(page);
  await armFreeze(page, new Function('return window.__fgBattle.sim.zones.some((z) => z.fire)') as () => boolean, 4);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { firePools: Map<number, { group: { visible: boolean; parent: unknown; position: { x: number; z: number }; userData: { kind?: string } } }>; zones: Map<number, unknown> };
    const z = b.sim.zones.find((q) => q.fire)!;
    const pool = [...v.firePools.values()][0];
    return { radius: z.radius, ticks: z.untilTick - b.sim.tick, isSuper: z.isSuper, pools: v.firePools.size, attached: !!pool?.group.parent, visible: pool?.group.visible, dx: pool ? pool.group.position.x - z.pos.x : 99, frost: v.zones.size, kind: pool?.group.userData.kind };
  });
  expect(st.radius).toBe(1);
  expect(st.pools).toBe(1);
  expect(st.kind).toBe('fire'); // ORBIT 구역은 불꽃 그대로
  expect(st.attached).toBe(true);
  expect(st.visible).toBe(true);
  expect(Math.abs(st.dx)).toBeLessThan(0.01);
  expect(st.frost).toBe(0);
  // 지속 3초(90틱)
  expect(st.ticks).toBeGreaterThan(60);
  expect(st.ticks).toBeLessThanOrEqual(90);
  await shot(page, testInfo, 'orbit-q-fire.png');
});

test('ORBIT 기본 공격: 아무에게도 안 맞고 사거리 끝(또는 벽)에서 터져도 불길 구역이 화면에 나온다', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'orbit');
  await standByDummy(page);
  await armFreeze(page, new Function('return window.__fgBattle.sim.zones.some((z) => z.fire)') as () => boolean, 4);
  // 과녁이 없는 쪽(왼쪽 위 잔디 방향)으로 직접 조준해 쏜다
  await page.evaluate(() => (window as QaWindow).__fgBattle!.queueAttack({ x: -1, y: 0 }));
  await waitFrozen(page);
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { firePools: Map<number, unknown> };
    return { zones: b.sim.zones.filter((z) => z.fire).length, pools: v.firePools.size };
  });
  expect(st.zones).toBe(1);
  expect(st.pools).toBe(1);
  await shot(page, testInfo, 'orbit-q-fire-miss.png');
});

test('ORBIT 궁극기: 낙하 표식(원 + 차오르는 링)이 먼저 깔린다', async ({ page }, testInfo) => {
  await openBattle(page, 'orbit');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await armFreeze(page, new Function(`return ${playerEvent('barrage')}()`) as () => boolean, 4);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const ev = await waitForEvent(page, { type: 'barrage', unitId: '$player' });
  expect(ev.shots).toBe(6);
  const state = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { lobs: Map<number, { fx?: unknown }> };
    return { strikes: b.sim.lobs.filter((l) => l.strike).length, markers: [...v.lobs.values()].filter((l) => l.fx).length, tick: b.sim.tick };
  });
  expect(state.strikes).toBe(6);
  expect(state.markers).toBe(6);
  await shot(page, testInfo, 'orbit-r-markers.png');
});

test('ORBIT 궁극기: ORBIT 몸에서 로켓이 발사되어 낙하 지점으로 날아간다(땅에서 솟는 빛기둥 없음)', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'orbit');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  // 시전 틱 + 18틱: 첫 발은 0.75 지점, 둘째는 0.42, 셋째는 0.08 지점을 날고 있다(발사 간격 8틱)
  await page.evaluate(() => {
    const w = window as QaWindow & { __cast?: number };
    const sim = w.__fgBattle!.sim as unknown as { step: (i: unknown) => unknown[]; lobs: { strike?: boolean; startTick: number }[]; tick: number };
    const prev = sim.step;
    sim.step = function (this: unknown, inputs: unknown) {
      if (w.__cast !== undefined && sim.tick >= w.__cast + 18) return [];
      const ev = prev.call(this, inputs);
      if (w.__cast === undefined && sim.lobs.some((l) => l.strike)) w.__cast = sim.tick;
      return ev;
    };
  });
  await armFreeze(page, new Function('return window.__cast !== undefined && window.__fgBattle.sim.tick >= window.__cast + 18') as () => boolean, 6);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const { airborne, visible } = await rocketsInScene(page);
  expect(visible).toBe(3);
  expect(airborne).toBeGreaterThanOrEqual(2);
  const info = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { scene: { traverse: (f: (o: { geometry?: { type: string; parameters?: { height?: number } } }) => void) => void } };
    let columns = 0;
    v.scene.traverse((o) => {
      // 땅에서 솟는 빛기둥(높이 3.2 원기둥)은 없어야 한다
      if (o.geometry?.type === 'CylinderGeometry' && o.geometry.parameters?.height === 3.2) columns++;
    });
    return { columns, strikes: b.sim.lobs.filter((l) => l.strike).length };
  });
  expect(info.columns).toBe(0);
  expect(info.strikes).toBe(6);
  await shot(page, testInfo, 'orbit-r-flight.png');
});

test('ORBIT 궁극기: 0.8초 뒤 차례로 폭발', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBattle(page, 'orbit');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  const mark = await eventMark(page);
  await page.keyboard.press('e');
  const cast = await waitForEvent(page, { type: 'barrage', unitId: '$player' }, mark);
  const t0 = cast.tick;
  // 세 번째 폭발이 난 프레임을 잡는다(앞의 폭발 흔적과 아직 남은 표식이 함께 보인다)
  await armFreeze(page, new Function("return window.__qa.events.filter((e) => e.type === 'explode').length >= 3") as () => boolean, 2);
  await waitFrozen(page);
  const ex = await page.evaluate(() => (window as QaWindow).__qa!.events.filter((e) => e.type === 'explode'));
  expect(ex.length).toBeGreaterThanOrEqual(3);
  expect(ex[0]!.tick - t0).toBeGreaterThanOrEqual(23); // 약 0.8초(24틱) 지연
  expect(ex[1]!.tick - ex[0]!.tick).toBeGreaterThanOrEqual(6); // 0.25초 간격
  expect(await fxCount(page)).toBeGreaterThan(3);
  await shot(page, testInfo, 'orbit-r-blasts.png');
});

test('ALEMBIC 기본 공격: 회전하는 플라스크가 포물선으로 날아간다', async ({ page }, testInfo) => {
  await openBattle(page, 'alembic');
  await shot(page, testInfo, 'alembic-idle.png');
  await standByDummy(page);
  await armFreeze(page, new Function('return window.__fgBattle.sim.lobs.length > 0') as () => boolean, 3);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const flask = await page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { lobs: Map<number, { flask?: boolean; shell: { visible: boolean; position: { y: number } } }> };
    return [...v.lobs.values()].map((l) => ({ flask: !!l.flask, visible: l.shell.visible, y: l.shell.position.y }));
  });
  expect(flask).toHaveLength(1);
  expect(flask[0]!.flask).toBe(true);
  expect(flask[0]!.visible).toBe(true);
  // 술병: 껍데기 안에 유리 몸통·목·코르크·액체가 들어 있고 출렁임 함수가 있다
  const bottle = await page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as { lobs: Map<number, { shell: { children: unknown[]; userData: Record<string, unknown> } }> };
    const sh = [...v.lobs.values()][0]!.shell;
    return { kids: sh.children.length, anim: typeof sh.userData.anim, flash: typeof sh.userData.flash };
  });
  expect(bottle.kids).toBeGreaterThanOrEqual(8);
  expect(bottle.anim).toBe('function');
  expect(bottle.flash).toBe('function');
  await shot(page, testInfo, 'alembic-q-flight.png');
});

test('ALEMBIC 기본 공격: 깨지는 폭발 + 독 웅덩이(테두리 팀 색)', async ({ page }, testInfo) => {
  await openBattle(page, 'alembic');
  await standByDummy(page);
  await armFreeze(page, new Function('return window.__fgBattle.sim.zones.some((z) => z.fire)') as () => boolean, 2);
  await page.keyboard.press('Space');
  await waitFrozen(page);
  const st = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const v = b.view as unknown as { firePools: Map<number, { group: { userData: { kind?: string } } }>; zones: Map<number, unknown> };
    return { fire: b.sim.zones.filter((z) => z.fire).length, pools: v.firePools.size, frost: v.zones.size, kind: [...v.firePools.values()][0]?.group.userData.kind };
  });
  expect(st.fire).toBe(1);
  expect(st.pools).toBe(1); // 서리 지대 그림이 아니라 웅덩이
  expect(st.kind).toBe('poison'); // ORBIT 불길(fire)과 다른 독 웅덩이
  expect(st.frost).toBe(0);
  expect(await fxCount(page)).toBeGreaterThan(0);
  await shot(page, testInfo, 'alembic-q-pool.png');
});

test('ALEMBIC 궁극기: 큰 플라스크 폭발 + 넓은 독 웅덩이', async ({ page }, testInfo) => {
  await openBattle(page, 'alembic');
  await standByDummy(page);
  await setSuperCharge(page, 1);
  await armFreeze(page, new Function('return window.__fgBattle.sim.zones.some((z) => z.fire && z.radius > 1.5)') as () => boolean, 2);
  await page.keyboard.press('e');
  await waitFrozen(page);
  const r = await page.evaluate(() => (window as QaWindow).__fgBattle!.sim.zones.find((z) => z.fire)!.radius);
  expect(r).toBeCloseTo(1.8, 2);
  const kind = await page.evaluate(() => [...((window as QaWindow).__fgBattle!.view as unknown as { firePools: Map<number, { group: { userData: { kind?: string } } }> }).firePools.values()][0]?.group.userData.kind);
  expect(kind).toBe('poison');
  await shot(page, testInfo, 'alembic-r-pool.png');
});

/** 조준 표시: setAim으로 모양을 띄우고 찍은 뒤, 모양 종류(userData.kind)를 돌려준다 */
async function aimShot(page: Page, testInfo: TestInfo, id: FighterId, which: 'attack' | 'super', vec: { x: number; y: number }, name: string) {
  // 입력 계층이 가끔 조준을 지우므로(손가락이 없을 때) 매번 다시 띄우며 모양이 보일 때까지 기다린다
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

test('조준 표시 TOTEM: 일직선 4.0타일, 소환 위치 마커', async ({ page }, testInfo) => {
  await openBattle(page, 'totem');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'totem', 'attack', { x: 1, y: 0 }, 'aim-totem-attack.png')).toBe('burst:4');
  expect(await aimShot(page, testInfo, 'totem', 'super', { x: 1, y: 0 }, 'aim-totem-super.png')).toBe('summon:5');
});

test('조준 표시 ORBIT: 6.5타일 직선, 포격 조준 원(반경 1.6 + 낙하 점)', async ({ page }, testInfo) => {
  await openBattle(page, 'orbit');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'orbit', 'attack', { x: 1, y: 0 }, 'aim-orbit-attack.png')).toBe('burst:6.5');
  expect(await aimShot(page, testInfo, 'orbit', 'super', { x: 0.7, y: 0 }, 'aim-orbit-super.png')).toBe('lob:7');
});

test('조준 표시 ALEMBIC: 착탄 원 + 웅덩이 반지름 링', async ({ page }, testInfo) => {
  await openBattle(page, 'alembic');
  await standByDummy(page);
  expect(await aimShot(page, testInfo, 'alembic', 'attack', { x: 0.8, y: 0 }, 'aim-alembic-attack.png')).toBe('lob:5.8');
  expect(await aimShot(page, testInfo, 'alembic', 'super', { x: 0.8, y: 0 }, 'aim-alembic-super.png')).toBe('lob:5.8');
});
