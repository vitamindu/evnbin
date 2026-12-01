import {
  type QaWindow,
  DUMMIES,
  TURRET_RANGE_TILES,
  YARD,
  circleFree,
  eventMark,
  openBattle,
  setSuperCharge,
  simTick,
  teleport,
  waitCameraSettled,
  waitForEvent,
  waitTicks,
} from './battle-helpers';
import { expect, gotoLobby, test } from './fixtures';
import { Tile, hasLineOfSight } from '../src/game/world';
import type { Vec2 } from '../src/game/types';

/**
 * KARIA(단계 7): 모델·카드, 조준 표시 3가지(E 하이라이트 / W 원 + 원소 아이콘 / 취소 ×), Q 링 탄,
 * 처형 경로, 벽 윤곽 폭발, 속박 고리, 은신 반투명. 이펙트 장면은 프레임을 멈추고(requestAnimationFrame 무력화) 스크린샷을 찍는다.
 */

interface KariaFxPeek {
  aimGroup: { visible: boolean };
  aimCircle: { visible: boolean };
  aimTargetRing: { visible: boolean };
  aimRange: { visible: boolean };
  aimLines: unknown[];
  aimCircleFill: { material: { color: { getHexString(): string } } };
}
type ViewPeek = { karia: KariaFxPeek; shots: Map<number, { obj: { children: { geometry?: { type: string } }[] } }>; units: Map<number, { model: { root: { userData: Record<string, { visible: boolean }>; traverse(f: (o: unknown) => void): void } } }> };

const d2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const turrets = DUMMIES.filter((d) => d.behavior === 'turret').map((d) => d.pos);
const farFromTurret = (p: Vec2) => turrets.every((t) => d2(t, p) > TURRET_RANGE_TILES + 1);
const nearDummy = (p: Vec2, r = 2.5) => DUMMIES.some((d) => d2(d.pos, p) < r);

function floorSpots(): Vec2[] {
  const out: Vec2[] = [];
  for (let y = 0; y < YARD.height; y++)
    for (let x = 0; x < YARD.width; x++) {
      const p = { x: x + 0.5, y: y + 0.5 };
      if (YARD.get(x, y) === Tile.Floor && circleFree(p, 0.5) && farFromTurret(p) && !nearDummy(p)) out.push(p);
    }
  return out;
}

/** 서 있을 자리와, 그 자리에서 7타일 안에 있는 `tile` 종류 타일(정확히 그 칸 중심을 조준하는 aim) */
function spotForTile(tile: Tile): { spot: Vec2; aim: Vec2; target: Vec2 } {
  for (let ty = 0; ty < YARD.height; ty++)
    for (let tx = 0; tx < YARD.width; tx++) {
      if (YARD.get(tx, ty) !== tile) continue;
      const target = { x: tx + 0.5, y: ty + 0.5 };
      // 카메라는 내 위치가 화면 위쪽 절반 가운데라, 위쪽·옆 목표가 화면에 들어온다
      for (const s of floorSpots()) {
        const d = d2(s, target);
        if (d < 3 || d > 4.2 || target.y > s.y + 0.5) continue;
        return { spot: s, aim: { x: (target.x - s.x) / 7, y: (target.y - s.y) / 7 }, target };
      }
    }
  throw new Error(`no spot for tile ${tile}`);
}

/** 더미에서 2.2~2.9타일 떨어진, 시야가 트인 자리(E 대상 3.45타일 안) */
function closeSpot(dummy: Vec2): Vec2 {
  const s = floorSpots().find((p) => d2(p, dummy) >= 2.2 && d2(p, dummy) <= 2.9 && hasLineOfSight(YARD, p, dummy));
  if (!s) throw new Error('no close spot');
  return s;
}

/** 바닥 칸만 7타일 안에 있는 방향(취소 ×) */
function spotForFloor(): { spot: Vec2; aim: Vec2 } {
  for (const s of floorSpots()) {
    const t = { x: s.x + 4, y: s.y };
    if (YARD.get(Math.floor(t.x), Math.floor(t.y)) === Tile.Floor) return { spot: s, aim: { x: 4 / 7, y: 0 } };
  }
  throw new Error('no floor spot');
}

/** 앞(dir)으로 3칸이 비어 있고 4번째가 벽인 자리(충격파가 벽에 닿는다) */
function spotForWall(): { spot: Vec2; aim: Vec2 } {
  const dirs: Vec2[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
  for (const s of floorSpots()) {
    for (const d of dirs) {
      const tiles = [1, 2, 3, 4].map((i) => YARD.get(Math.floor(s.x + d.x * i), Math.floor(s.y + d.y * i)));
      const open = tiles.slice(0, 3).every((t) => t === Tile.Floor);
      const wall = tiles[3] === Tile.Wall || tiles[3] === Tile.HardWall;
      if (open && wall) return { spot: s, aim: d };
    }
  }
  throw new Error('no wall run');
}

const shot = (page: import('@playwright/test').Page, name: string, testInfo: import('@playwright/test').TestInfo) => page.screenshot({ path: testInfo.outputPath(name) });

/**
 * `type` 이벤트가 기록된 뒤 `frames`번째 프레임이 그려지는 순간 렌더 루프를 멈춘다(마지막 장면이 화면에 남는다).
 * 이펙트가 0.2~0.4초라 느린 화면(swiftshader)에서는 이벤트를 본 뒤에 멈추면 이미 사라져 있다.
 */
async function armFreeze(page: import('@playwright/test').Page, predicate: () => boolean, frames = 1) {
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
/**
 * 시뮬레이션을 멈춘다: 조건이 처음 참이 된 틱부터 `extra`틱 뒤에 sim.step이 아무것도 하지 않는다(렌더는 계속된다).
 * 링 탄은 0.25초 만에 사라져서 느린 화면에서는 이렇게 중간에 세워야 보인다.
 */
async function pauseSimWhen(page: import('@playwright/test').Page, predicate: () => boolean, extra: number) {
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
const waitFrozen = (page: import('@playwright/test').Page) => page.waitForFunction(() => (window as unknown as { __frozen?: boolean }).__frozen === true, null, { polling: 100, timeout: 60_000 });

test('KARIA 카드와 상세 화면(여왕 모델, 보라/금)', async ({ page }, testInfo) => {
  await gotoLobby(page);
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fcard[data-fighter="karia"] .fcard-name')).toHaveText('KARIA');
  await shot(page, 'karia-grid.png', testInfo);
  await page.locator('.fcard[data-fighter="karia"]').tap();
  await expect(page.locator('.detail-name')).toHaveText('KARIA');
  await expect(page.locator('body')).toContainText('Royal Strike');
  await expect(page.locator('body')).toContainText('End of the Realm');
  await page.waitForTimeout(900);
  await shot(page, 'karia-detail.png', testInfo);
});

test('KARIA 조준 표시: Q·R 직사각형, 스킬 E 하이라이트 / W 원소 아이콘 / 취소 ×', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openBattle(page, 'karia');
  await expect(page.locator('.stick-skill')).toBeVisible();
  await expect(page.locator('.stick-skill')).toHaveClass(/is-element/);
  await expect(page.locator('.stick-skill .skill-ring')).toBeVisible();

  // Q: 3 × 1.35, R: 5 × 3.5
  const aimBox = async (which: 'attack' | 'super') => {
    await page.evaluate((w) => {
      const b = (window as QaWindow).__fgBattle!;
      b.view.setAim({ unitId: b.playerId, which: w, aim: { x: 0.9, y: 0 } });
    }, which);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const v = (window as QaWindow).__fgBattle!.view as unknown as { aimShapes: Map<string, { visible: boolean; children: { geometry: { parameters: { width: number; height: number } } }[] }> };
          const vis = [...v.aimShapes.values()].find((o) => o.visible);
          const p = vis?.children[0]?.geometry.parameters;
          return p ? [Math.round(p.width * 100) / 100, Math.round(p.height * 100) / 100] : null;
        }),
      )
      .toEqual(which === 'attack' ? [3, 1.36] : [5, 3.5]);
  };
  await aimBox('attack');
  await aimBox('super');
  await page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));

  // E: 더미가 ±10°·3.45타일 안에 있으면 원은 숨기고 대상을 강조
  const dummy = DUMMIES.find((d) => d.behavior === 'idle' && floorSpots().some((p) => d2(p, d.pos) >= 2.2 && d2(p, d.pos) <= 2.9 && hasLineOfSight(YARD, p, d.pos)))!.pos;
  const spot = closeSpot(dummy);
  await teleport(page, spot.x, spot.y);
  const toDummy = { x: (dummy.x - spot.x) / d2(dummy, spot), y: (dummy.y - spot.y) / d2(dummy, spot) };
  await waitCameraSettled(page);
  const setSkillAim = (aim: Vec2) =>
    page.evaluate((a) => {
      const b = (window as QaWindow).__fgBattle!;
      b.view.setAim({ unitId: b.playerId, which: 'skill', aim: a });
    }, aim);
  const peek = () =>
    page.evaluate(() => {
      const k = ((window as QaWindow).__fgBattle!.view as unknown as ViewPeek).karia;
      return {
        group: k.aimGroup.visible,
        circle: k.aimCircle.visible,
        target: k.aimTargetRing.visible,
        lines: k.aimLines.length,
        fill: k.aimCircleFill.material.color.getHexString(),
      };
    });
  await setSkillAim({ x: toDummy.x * 0.6, y: toDummy.y * 0.6 });
  await expect.poll(peek).toMatchObject({ group: true, target: true, circle: false, lines: 2 });
  await page.waitForTimeout(400);
  await shot(page, 'karia-aim-E.png', testInfo);

  // W: 물 칸 → 하늘색 원 + 물방울, 수풀 → 연두, 벽 → 주황
  const cases: { tile: Tile; fill: string; name: string }[] = [
    { tile: Tile.Water, fill: '7fd8ff', name: 'water' },
    { tile: Tile.Bush, fill: '9be15d', name: 'grass' },
    { tile: Tile.Wall, fill: 'ff9a2e', name: 'earth' },
  ];
  for (const c of cases) {
    const w = spotForTile(c.tile);
    await teleport(page, w.spot.x, w.spot.y);
    await waitCameraSettled(page);
    await setSkillAim(w.aim);
    await expect.poll(peek).toMatchObject({ group: true, circle: true, target: false, fill: c.fill });
    await page.waitForTimeout(300);
    await shot(page, `karia-aim-W-${c.name}.png`, testInfo);
  }
  // 바닥 칸 → 빨간 ×(취소)
  const f = spotForFloor();
  await teleport(page, f.spot.x, f.spot.y);
  await waitCameraSettled(page);
  await setSkillAim(f.aim);
  await expect.poll(peek).toMatchObject({ circle: true, target: false, fill: 'ff3b4a' });
  await page.waitForTimeout(300);
  await shot(page, 'karia-aim-cancel.png', testInfo);
  // 조준을 끄면 모두 사라진다
  await page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));
  await expect.poll(peek).toMatchObject({ group: false });
});

test('KARIA 스킬 버튼: W로 원소 흡수 → 가운데 아이콘 + 쿨타임 링, Q 링 탄, 처형 경로', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'karia');
  const w = spotForTile(Tile.Water);
  await teleport(page, w.spot.x, w.spot.y);
  await waitCameraSettled(page);
  const stick = page.locator('.stick-skill');
  await expect(stick).not.toHaveClass(/is-cooldown/);

  // W: 물 흡수 + 돌진
  const mark = await eventMark(page);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSkill(a), w.aim);
  const absorbed = await waitForEvent(page, { type: 'elementAbsorbed', unitId: '$player' }, mark);
  expect(absorbed.element).toBe('water');
  await expect(stick).toHaveAttribute('data-element', 'water');
  await expect(stick.locator('.knob-el svg')).toHaveCount(1);
  await expect(stick).toHaveClass(/is-cooldown/);
  await expect(stick.locator('.stick-tag')).toHaveText(/^[1-7]$/);
  await waitTicks(page, 14);
  await shot(page, 'karia-skill-cooldown.png', testInfo);

  // Q: 물 원소 링 탄(하늘색). 더미 쪽으로 쏜다
  const dummy = DUMMIES.find((d) => d.behavior === 'idle' && floorSpots().some((p) => d2(p, d.pos) >= 2.2 && d2(p, d.pos) <= 2.9 && hasLineOfSight(YARD, p, d.pos)))!.pos;
  const spot = closeSpot(dummy);
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  const aim = { x: (dummy.x - spot.x) / d2(dummy, spot), y: (dummy.y - spot.y) / d2(dummy, spot) };
  await pauseSimWhen(page, () => (window as QaWindow).__fgBattle!.sim.projectiles.some((p) => p.ownerId === (window as QaWindow).__fgBattle!.playerId), 2);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueAttack(a), aim);
  await page.waitForFunction(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as ViewPeek;
    return [...v.shots.values()].some((s) => s.obj.children.some((c) => c.geometry?.type === 'TorusGeometry'));
  }, null, { polling: 100 });
  // 원소가 소모되어 버튼 가운데가 비고, 발밑 문양도 사라진다
  await expect(stick).toHaveAttribute('data-element', '');
  await page.waitForTimeout(700);
  await shot(page, 'karia-q-ring.png', testInfo);
});

test('KARIA 처형 경로 띠와 돌진 잔상', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'karia');
  const w = spotForTile(Tile.Bush);
  await teleport(page, w.spot.x, w.spot.y);
  await waitCameraSettled(page);
  // 수풀 원소를 흡수한 뒤
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSkill(a), w.aim);
  await waitForEvent(page, { type: 'elementAbsorbed', unitId: '$player' });
  await page.waitForFunction(() => !(window as QaWindow).__fgBattle!.player.action);
  // 쿨타임을 지우고 더미를 향해 E 돌진, 돌진이 시작되면 Q(버퍼) → 처형
  const dummy = DUMMIES.find((d) => d.behavior === 'idle' && floorSpots().some((p) => d2(p, d.pos) >= 2.2 && d2(p, d.pos) <= 2.9 && hasLineOfSight(YARD, p, d.pos)))!.pos;
  const spot = closeSpot(dummy);
  await teleport(page, spot.x, spot.y);
  await page.evaluate(() => {
    (window as QaWindow).__fgBattle!.player.skillReadyTick = 0;
  });
  await waitCameraSettled(page);
  const dir = { x: (dummy.x - spot.x) / d2(dummy, spot), y: (dummy.y - spot.y) / d2(dummy, spot) };
  const mark = await eventMark(page);
  await armFreeze(page, () => (window as QaWindow).__qa!.events.some((e) => e.type === 'execution'), 1);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSkill(a), dir);
  await waitForEvent(page, { type: 'queenDash', unitId: '$player' }, mark);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueAttack(a), dir);
  const ex = await waitForEvent(page, { type: 'execution', unitId: '$player' }, mark);
  expect(ex.element).toBe('grass');
  await waitFrozen(page);
  await shot(page, 'karia-execution.png', testInfo);
});

test('KARIA R: 벽에 닿으면 윤곽 폭발(이벤트 + 정지 화면)', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await openBattle(page, 'karia');
  const r = spotForWall();
  await teleport(page, r.spot.x, r.spot.y);
  await waitCameraSettled(page);
  await setSuperCharge(page, 1);
  const mark = await eventMark(page);
  await armFreeze(page, () => (window as QaWindow).__qa!.events.some((e) => e.type === 'shockwaveBlast'), 3);
  await page.evaluate((a) => (window as QaWindow).__fgBattle!.queueSuper(a), r.aim);
  await waitForEvent(page, { type: 'shockwaveSpawn', unitId: '$player' }, mark);
  const blast = await waitForEvent(page, { type: 'shockwaveBlast', unitId: '$player' }, mark);
  expect(blast.faces.length).toBeGreaterThan(0);
  // 폭발이 퍼지는 중간 장면에서 멈춘다
  await waitFrozen(page);
  await shot(page, 'karia-blast.png', testInfo);
});

test('KARIA 속박 고리와 은신 반투명', async ({ page }, testInfo) => {
  await openBattle(page, 'karia');
  const t0 = await simTick(page);
  await page.evaluate((t) => {
    const p = (window as QaWindow).__fgBattle!.player;
    p.rootedUntilTick = t + 300;
    p.stealthUntilTick = t + 300;
  }, t0);
  await expect(page.locator('.ub.is-me .ub-name')).toHaveText('속박');
  await page.waitForFunction(() => {
    const b = (window as QaWindow).__fgBattle!;
    const root = (b.view as unknown as ViewPeek).units.get(b.playerId)!.model.root;
    const rings = root.userData.rootRings;
    let ghost = false;
    root.traverse((o) => {
      const m = o as { isMesh?: boolean; name: string; material?: { transparent: boolean; opacity: number } };
      if (m.isMesh && m.name !== 'outline' && m.material?.transparent && Math.abs(m.material.opacity - 0.45) < 0.01) ghost = true;
    });
    return !!rings && rings.visible && ghost;
  });
  await waitCameraSettled(page);
  await page.screenshot({ path: testInfo.outputPath('karia-root-stealth.png'), clip: { x: 440, y: 220, width: 400, height: 300 } });
});
