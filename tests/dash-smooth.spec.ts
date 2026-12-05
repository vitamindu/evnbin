import type { Page } from '@playwright/test';
import { DUMMIES, TURRET_RANGE_TILES, YARD, circleFree, openBattle, teleport, type QaWindow } from './battle-helpers';
import { expect, test } from './fixtures';
import { Tile, hasLineOfSight } from '../src/game/world';
import type { FighterId } from '../src/data/fighters';
import type { Vec2 } from '../src/game/types';

/**
 * 돌진 스킬이 매끄럽게 그려지는가(오프라인 연습장).
 *
 * "화면에 그려지는 모델 위치와 카메라 위치"를 프레임마다 기록해서 불연속(멈춘 프레임, 갑작스런 점프, 되돌아감)을 수치로 본다.
 * swiftshader는 느려서 시간 기반으로 재면 틱 간격이 뒤죽박죽이므로, 실제 렌더 루프를 멈추고(세션의 update를 가로챔)
 * 결정적인 프레임 시간(90Hz·60Hz·불규칙)으로 `session.update(t, dt)`를 직접 호출한다. 그리면 틱은 sim.tick 기준으로만 진행한다.
 * 각 프레임 뒤에 모델 root 위치·카메라 위치·모델의 화면 좌표(설계 px)를 읽는다(렌더는 하지 않아도 같은 값이다).
 */

interface Frame {
  tick: number;
  action: string | null;
  mx: number;
  mz: number;
  cx: number;
  cz: number;
  sx: number;
  sy: number;
  dt: number;
}
type Script = { frame: number; type: 'skill' | 'attack' | 'super'; aim: Vec2 | null }[];

const turrets = DUMMIES.filter((d) => d.behavior === 'turret').map((d) => d.pos);
const d2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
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

const clear = (a: Vec2, dir: number, dist: number) => {
  for (let t = 0; t <= dist; t += 0.05) if (!circleFree({ x: a.x + Math.cos(dir) * t, y: a.y + Math.sin(dir) * t }, 0.5)) return false;
  return true;
};

/** 앞으로 `dist`칸이 비어 있는 자리와 방향(카메라가 가장자리에 막히지 않게 맵 가운데 쪽을 고른다) */
function openRun(dist: number): { spot: Vec2; dir: number } {
  const cx = YARD.width / 2;
  const cy = YARD.height / 2;
  const spots = floorSpots().sort((a, b) => d2(a, { x: cx, y: cy }) - d2(b, { x: cx, y: cy }));
  for (const s of spots) {
    for (let i = 0; i < 8; i++) {
      const dir = (i * Math.PI) / 4;
      if (clear(s, dir, dist)) return { spot: s, dir };
    }
  }
  throw new Error('no open run');
}

/** 서 있는 자리에서 dist 타일 안에 `tile` 칸이 있고 시야가 트인 곳 */
function spotForTile(tile: Tile): { spot: Vec2; aim: Vec2 } {
  for (let ty = 0; ty < YARD.height; ty++)
    for (let tx = 0; tx < YARD.width; tx++) {
      if (YARD.get(tx, ty) !== tile) continue;
      const target = { x: tx + 0.5, y: ty + 0.5 };
      for (const s of floorSpots()) {
        const d = d2(s, target);
        if (d < 3 || d > 4.2 || target.y > s.y + 0.5) continue;
        return { spot: s, aim: { x: (target.x - s.x) / 7, y: (target.y - s.y) / 7 } };
      }
    }
  throw new Error(`no spot for tile ${tile}`);
}

function closeSpot(dummy: Vec2): Vec2 {
  const s = floorSpots().find((p) => d2(p, dummy) >= 2.2 && d2(p, dummy) <= 2.9 && hasLineOfSight(YARD, p, dummy));
  if (!s) throw new Error('no close spot');
  return s;
}

/**
 * 렌더 루프를 멈추고 결정적인 프레임 시간으로 `frames`번 session.update를 부른다.
 * `script`의 frame번째 프레임 직전에 입력을 넣는다. hz: 고정 주사율, 'jitter'는 6~20ms 사이 의사난수 프레임 시간.
 */
async function sample(page: Page, script: Script, frames: number, hz: number | 'jitter'): Promise<Frame[]> {
  return page.evaluate(
    ([scr, n, rate]) => {
      const w = window as QaWindow;
      const b = w.__fgBattle!;
      const proto = Object.getPrototypeOf(b) as { update(t: number, dt: number): void };
      const real = proto.update;
      (b as unknown as { update: () => void }).update = () => {}; // 실제 루프(Stage)는 아무것도 못 한다
      const view = b.view as unknown as { units: Map<number, { model: { root: { position: { x: number; z: number } } } }>; camera: { position: { x: number; z: number }; updateMatrixWorld(f?: boolean): void }; toDesign(p: { x: number; y: number }, h: number): { x: number; y: number } };
      let t = 1000;
      let seed = 12345;
      const out: Frame[] = [];
      for (let i = 0; i < n; i++) {
        for (const s of scr) {
          if (s.frame !== i) continue;
          if (s.type === 'skill') b.queueSkill(s.aim);
          else if (s.type === 'attack') b.queueAttack(s.aim);
          else b.queueSuper(s.aim);
        }
        let dt: number;
        if (rate === 'jitter') {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          dt = 0.006 + (seed / 0x7fffffff) * 0.014;
        } else dt = 1 / rate;
        t += dt;
        real.call(b, t, dt);
        const m = view.units.get(b.playerId)!.model.root.position;
        view.camera.updateMatrixWorld(true);
        const s = view.toDesign({ x: m.x, y: m.z }, 0);
        out.push({ tick: b.sim.tick, action: b.player.action ? b.player.action.kind : null, mx: m.x, mz: m.z, cx: view.camera.position.x, cz: view.camera.position.z, sx: s.x, sy: s.y, dt });
      }
      delete (b as unknown as { update?: unknown }).update;
      return out;
    },
    [script, frames, hz] as const,
  );
}

interface Stats {
  frames: number;
  /** 돌진 구간(시작 틱~끝 틱) 안의 프레임 수 */
  dashFrames: number;
  /** 화면 이동량(px/프레임) 최소·중앙·최대 */
  min: number;
  med: number;
  max: number;
  /** 중앙값의 25% 미만만 움직인 프레임 수(멈춤) */
  stalls: number;
  /** 중앙값의 2.5배를 넘게 움직인 프레임 수(튐) */
  jumps: number;
  /** 돌진 방향과 반대로 움직인 프레임 수 */
  reversals: number;
  /** 카메라(월드 타일/프레임) 중앙·최대 */
  camMed: number;
  camMax: number;
}

const DASH = new Set(['dash', 'chainDash', 'queenDash']);

/** 돌진이 시작된 프레임(행동이 처음 돌진이 된 프레임)부터 끝난 프레임까지를 본다(양끝 1틱 여유는 가속·감속이 아니라 시작·끝이라 뺀다) */
export function analyse(fr: Frame[]): Stats {
  const first = fr.findIndex((f) => f.action && DASH.has(f.action));
  let last = first;
  for (let i = first; i < fr.length; i++) if (fr[i]!.action && DASH.has(fr[i]!.action!)) last = i;
  // 모델은 시작 틱에 안 움직이고(돌진은 다음 틱부터) 보간으로 한 틱 더 늦다(최대 6프레임). 시작 틱 + 끝 틱 사이의 중간 구간만 평가한다
  const lo = first + 7;
  const hi = Math.min(fr.length - 1, last + 1); // 모델은 보간 때문에 틱 하나 늦게 도착한다
  const steps: number[] = [];
  const cam: number[] = [];
  let reversals = 0;
  const dirx = fr[hi]!.mx - fr[lo]!.mx;
  const dirz = fr[hi]!.mz - fr[lo]!.mz;
  for (let i = lo + 1; i <= hi; i++) {
    const a = fr[i - 1]!;
    const c = fr[i]!;
    steps.push((Math.hypot(c.mx - a.mx, c.mz - a.mz) / c.dt / 90) * 100); // 90Hz 프레임으로 환산한 이동량(타일×100). 프레임 시간이 불규칙해도 속도로 비교한다. 화면 좌표는 카메라가 따라잡는 중이라 균일하지 않으므로(정상) 모델의 월드 이동으로 본다
    cam.push(Math.hypot(c.cx - a.cx, c.cz - a.cz));
    if ((c.mx - a.mx) * dirx + (c.mz - a.mz) * dirz < -1e-6) reversals++;
  }
  const sorted = [...steps].sort((p, q) => p - q);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const camSorted = [...cam].sort((p, q) => p - q);
  return {
    frames: fr.length,
    dashFrames: last - first + 1,
    min: Math.min(...steps),
    med,
    max: Math.max(...steps),
    stalls: steps.filter((s) => s < 0.5).length,
    jumps: steps.filter((s) => s > med * 2.5).length,
    reversals,
    camMed: camSorted[Math.floor(camSorted.length / 2)] ?? 0,
    camMax: Math.max(...cam),
  };
}

const fmt = (s: Stats) =>
  `frames=${s.dashFrames} world step(0.01타일) min=${s.min.toFixed(1)} med=${s.med.toFixed(1)} max=${s.max.toFixed(1)} stalls=${s.stalls} jumps=${s.jumps} reversals=${s.reversals} cam med=${s.camMed.toFixed(3)} max=${s.camMax.toFixed(3)}`;

/** 화면에서 한 프레임에 움직이는 양은 균일해야 한다: 멈춘 프레임·튀는 프레임·되돌아감이 없고, 최대/중앙값이 작아야 한다 */
function expectSmooth(name: string, s: Stats) {
  console.log(`[dash-smooth] ${name}: ${fmt(s)}`);
  expect(s.dashFrames, `${name}: 돌진 구간이 기록됨`).toBeGreaterThan(6);
  expect(s.reversals, `${name}: 되돌아간 프레임`).toBe(0);
  expect(s.stalls, `${name}: 멈춘 프레임`).toBe(0);
  expect(s.jumps, `${name}: 튀는 프레임`).toBe(0);
  expect(s.max / Math.max(1e-6, s.med), `${name}: 최대/중앙 이동량`).toBeLessThan(1.6);
}

const RATES: (number | 'jitter')[] = [90, 60, 'jitter'];

/** 돌진 전에 카메라를 안정시키기 위한 가만히 있는 프레임 수(90Hz 기준 약 1.1초) */
const SETTLE = 100;

async function prepare(page: Page, fighter: FighterId, spot: Vec2, charge = false) {
  await openBattle(page, fighter);
  await teleport(page, spot.x, spot.y);
  if (charge)
    await page.evaluate(() => {
      (window as QaWindow).__fgBattle!.player.superCharge = 1;
    });
}

test.describe('돌진 스킬이 매끄럽게 그려진다 (오프라인)', () => {
  test('CHAINER E1(chainDash)', async ({ page }) => {
    test.setTimeout(120_000);
    const run = openRun(3);
    await prepare(page, 'chainer', run.spot);
    const aim = { x: Math.cos(run.dir), y: Math.sin(run.dir) };
    for (const hz of RATES) {
      // 쿨타임이 있으므로 시뮬레이션 틱을 빨리 감지 못 하니, 매번 쿨타임을 지운다
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.chainSkillReadyTick = 0;
        b.player.chainSkillPhase = undefined;
        b.player.pos = { x: p.x, y: p.y };
      }, run.spot);
      const fr = await sample(page, [{ frame: SETTLE, type: 'skill', aim }], SETTLE + 60, hz);
      expectSmooth(`chainer E1 @${hz}`, analyse(fr));
    }
  });

  test('CHAINER E1 → E2 날아가기(chainFlight)', async ({ page }) => {
    test.setTimeout(120_000);
    const dummy = DUMMIES.find((d) => d.behavior === 'idle' && floorSpots().some((p) => d2(p, d.pos) >= 3.4 && d2(p, d.pos) <= 4.4 && hasLineOfSight(YARD, p, d.pos)))!;
    const spot = floorSpots().find((p) => d2(p, dummy.pos) >= 3.4 && d2(p, dummy.pos) <= 4.4 && hasLineOfSight(YARD, p, dummy.pos))!;
    await prepare(page, 'chainer', spot);
    const aim = { x: (dummy.pos.x - spot.x) / 7, y: (dummy.pos.y - spot.y) / 7 };
    for (const hz of RATES) {
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.chainSkillReadyTick = 0;
        b.player.chainSkillPhase = undefined;
        b.player.pos = { x: p.x, y: p.y };
      }, spot);
      // E1 후 곧바로 E2(사슬)
      const fr = await sample(page, [{ frame: SETTLE, type: 'skill', aim }, { frame: SETTLE + 14, type: 'skill', aim }], SETTLE + 80, hz);
      const flight = fr.filter((f) => f.action === 'chainDash').length;
      console.log(`[dash-smooth] chainer E1+E2 @${hz}: chainDash frames=${flight}`);
      expect(flight).toBeGreaterThan(6);
    }
  });

  test('KARIA W / E', async ({ page }) => {
    test.setTimeout(120_000);
    const w = spotForTile(Tile.Water);
    await prepare(page, 'karia', w.spot);
    for (const hz of RATES) {
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.skillReadyTick = 0;
        b.player.skillWindowUntil = undefined;
        b.player.pos = { x: p.x, y: p.y };
      }, w.spot);
      const fr = await sample(page, [{ frame: SETTLE, type: 'skill', aim: w.aim }], SETTLE + 60, hz);
      expectSmooth(`karia W @${hz}`, analyse(fr));
    }
    const dummy = DUMMIES.find((d) => d.behavior === 'idle' && floorSpots().some((p) => d2(p, d.pos) >= 2.2 && d2(p, d.pos) <= 2.9 && hasLineOfSight(YARD, p, d.pos)))!;
    const spot = closeSpot(dummy.pos);
    for (const hz of RATES) {
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.skillReadyTick = 0;
        b.player.skillWindowUntil = undefined;
        b.player.pos = { x: p.x, y: p.y };
      }, spot);
      const aim = { x: (dummy.pos.x - spot.x) / 7, y: (dummy.pos.y - spot.y) / 7 };
      const fr = await sample(page, [{ frame: SETTLE, type: 'skill', aim }], SETTLE + 60, hz);
      expectSmooth(`karia E @${hz}`, analyse(fr));
    }
  });

  test('REAPER 평타 돌진', async ({ page }) => {
    test.setTimeout(120_000);
    const run = openRun(5);
    const aim = { x: Math.cos(run.dir), y: Math.sin(run.dir) };
    await prepare(page, 'reaper', run.spot);
    for (const hz of RATES) {
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.ammo = b.player.maxAmmo;
        b.player.pos = { x: p.x, y: p.y };
      }, run.spot);
      const fr = await sample(page, [{ frame: SETTLE, type: 'attack', aim }], SETTLE + 60, hz);
      expectSmooth(`reaper dash @${hz}`, analyse(fr));
    }
  });

  test('BOULDER 궁극기 돌진', async ({ page }) => {
    test.setTimeout(120_000);
    const run = openRun(5);
    const aim = { x: Math.cos(run.dir), y: Math.sin(run.dir) };
    await prepare(page, 'boulder', run.spot, true);
    // 부서지는 벽·지형이 한 번 돌진하면 바뀌므로 한 번만 잰다
    for (const hz of [90 as const]) {
      await page.evaluate((p) => {
        const b = (window as QaWindow).__fgBattle!;
        b.player.superCharge = 1;
        b.player.pos = { x: p.x, y: p.y };
      }, run.spot);
      const fr = await sample(page, [{ frame: SETTLE, type: 'super', aim }], SETTLE + 100, hz);
      expectSmooth(`boulder super @${hz}`, analyse(fr));
    }
  });
});
