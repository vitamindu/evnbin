import type { CDPSession, Page } from '@playwright/test';
import type { BattleSession } from '../src/battle/session';
import { FIGHTERS, type FighterId } from '../src/data/fighters';
import type { SimEvent, Vec2 } from '../src/game/types';
import { TRAINING_YARD } from '../src/data/maps/training';
import { Grid, Tile, circleBlocked, hasLineOfSight } from '../src/game/world';
import { PROFILE_KEY, expect, tapToLobby } from './fixtures';

/**
 * Phase 2 (battle) helpers. The battle screen exposes the running BattleSession as `window.__fgBattle`
 * when the URL has `?qa` (src/ui/screens/battle.ts). Everything here only reads that object, except the
 * explicit test levers (`teleport`, `setSuperCharge`, `setPlayer`) which poke sim state between ticks.
 *
 * swiftshader renders at ~5-10 fps and the session caps catch-up at 0.1 s per frame, so the sim runs
 * slower than real time (~10-17 ticks/s instead of 30). Always wait on sim state/ticks, never on wall time.
 */

export const NAMES = Object.fromEntries(FIGHTERS.map((f) => [f.id, f.name])) as Record<FighterId, string>;
export const MAX_HP: Record<FighterId, number> = { rivet: 3800, volley: 2800, boulder: 5600, hinako: 2400 };
export const FIGHTER_IDS: FighterId[] = ['rivet', 'volley', 'boulder', 'hinako'];

/**
 * TRAINING YARD facts derived from the map definition (no literal coordinates: the map can be redrawn).
 * Uses the same pure world code the sim uses.
 */
export const YARD = new Grid(TRAINING_YARD);
/** team-0 spawn (first `A`) */
export const SPAWN: Vec2 = { ...YARD.teamSpawns[0][0]! };
export const DUMMIES = YARD.dummySpawns.map((d) => ({ pos: { ...d.pos }, behavior: d.behavior }));
export const TURRET_RANGE_TILES = 8;

const free = (p: Vec2, r = 0.45) => !circleBlocked(YARD, p.x, p.y, r);
export const circleFree = free;
const floorCentres = (): Vec2[] => {
  const out: Vec2[] = [];
  for (let y = 0; y < YARD.height; y++)
    for (let x = 0; x < YARD.width; x++) if (YARD.get(x, y) === Tile.Floor) out.push({ x: x + 0.5, y: y + 0.5 });
  return out;
};
const d2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Breakable wall tile nearest the spawn whose centre is reachable by a straight shot (clear line up to the wall). */
export function nearestBreakableWall(maxDist: number): { tile: [number, number]; centre: Vec2 } {
  let best: { tile: [number, number]; centre: Vec2; d: number } | null = null;
  for (let y = 0; y < YARD.height; y++)
    for (let x = 0; x < YARD.width; x++) {
      if (YARD.get(x, y) !== Tile.Wall) continue;
      const c = { x: x + 0.5, y: y + 0.5 };
      const d = d2(SPAWN, c);
      if (d > maxDist || (best && d >= best.d)) continue;
      const k = (d - 0.75) / d; // stop just before the wall tile
      if (!hasLineOfSight(YARD, SPAWN, { x: SPAWN.x + (c.x - SPAWN.x) * k, y: SPAWN.y + (c.y - SPAWN.y) * k })) continue;
      best = { tile: [x, y], centre: c, d };
    }
  if (!best) throw new Error('no breakable wall in reach of the spawn');
  return best;
}

/**
 * A free, open floor spot (not bush) 3–4.5 tiles from `target` with line of sight, where `target` is the
 * nearest dummy, and (unless wanted) outside turret range.
 */
export function standNear(target: Vec2, opts: { nearTurretOk?: boolean } = {}): Vec2 {
  const turrets = DUMMIES.filter((d) => d.behavior === 'turret').map((d) => d.pos);
  const cands = floorCentres().filter((p) => {
    const d = d2(p, target);
    if (d < 3 || d > 4.5 || !free(p) || !hasLineOfSight(YARD, p, target)) return false;
    if (DUMMIES.some((o) => d2(o.pos, target) > 0.01 && d2(o.pos, p) <= d + 0.5)) return false;
    if (!opts.nearTurretOk && turrets.some((t) => d2(t, p) <= TURRET_RANGE_TILES + 1)) return false;
    return true;
  });
  if (!cands.length) throw new Error(`no spot near ${JSON.stringify(target)}`);
  // prefer an oblique angle so auto-aim is distinguishable from the default facing
  cands.sort((a, b) => Math.abs(Math.abs(b.x - target.x) - Math.abs(b.y - target.y)) - Math.abs(Math.abs(a.x - target.x) - Math.abs(a.y - target.y)));
  return cands.find((p) => Math.abs(p.x - target.x) >= 1 && Math.abs(p.y - target.y) >= 1) ?? cands[0]!;
}

/** Idle dummy that has a stand spot (out of turret range) next to it. */
export function idleDummyWithSpot(): { dummy: Vec2; spot: Vec2 } {
  for (const d of DUMMIES.filter((x) => x.behavior === 'idle')) {
    try {
      return { dummy: d.pos, spot: standNear(d.pos) };
    } catch {
      /* try the next one */
    }
  }
  throw new Error('no idle dummy with a free spot');
}

/** Free spot ~3 tiles from the turret with a clear line of sight (inside its range), not in a bush. */
export function turretSpot(): { turret: Vec2; spot: Vec2 } {
  const turret = DUMMIES.find((d) => d.behavior === 'turret')!.pos;
  const spot = floorCentres()
    .filter((p) => free(p) && d2(p, turret) >= 2.5 && d2(p, turret) <= 4 && hasLineOfSight(YARD, p, turret))
    .sort((a, b) => Math.abs(d2(a, turret) - 3) - Math.abs(d2(b, turret) - 3))[0];
  if (!spot) throw new Error('no spot near the turret');
  return { turret, spot };
}

/** Whether a straight move of a circle (radius r) from `a` by `dist` along `dir` stays clear. */
export function clearPath(a: Vec2, dir: number, dist: number, r: number) {
  for (let t = 0; t <= dist; t += 0.05) if (!free({ x: a.x + Math.cos(dir) * t, y: a.y + Math.sin(dir) * t }, r)) return false;
  return true;
}
/** Design-px centres from docs/03 / phase2-plan at 1280×800 (scale 1, so also CSS px). */
export const ATTACK_STICK: Vec2 = { x: 1140, y: 640 };
export const SUPER_BTN: Vec2 = { x: 1010, y: 700 };

export type QaEvent = SimEvent & { tick: number };
type EventType = SimEvent['type'];
/** A recorded event of one kind (with the tick it happened on). */
export type Ev<T extends EventType> = Extract<SimEvent, { type: T }> & { tick: number };
type Match<T extends EventType> = { type: T } & Record<string, string | number | boolean>;
export interface TraceRow {
  tick: number;
  x: number;
  y: number;
  action: string | null;
  alive: boolean;
  hp: number;
  ammo: number;
  charge: number;
  /** sim.lobs.length after the tick */
  lobs: number;
  /** player's own projectiles in flight after the tick */
  shots: number;
}
export interface QaRecorder {
  events: QaEvent[];
  trace: TraceRow[];
}
export type QaWindow = Window & { __fgBattle?: BattleSession; __qa?: QaRecorder; __qaCountdown?: string[] };

export interface PlayerState {
  tick: number;
  id: number;
  fighterId: FighterId;
  pos: Vec2;
  facing: number;
  hp: number;
  maxHp: number;
  ammo: number;
  superCharge: number;
  alive: boolean;
  action: string | null;
  move: Vec2;
}

/** Make `id` the selected fighter before the app boots (runs after the fixture's storage reset). */
export async function seedSelectedFighter(page: Page, id: FighterId) {
  await page.addInitScript(
    ([key, fighter]) => {
      try {
        if (!localStorage.getItem(key!)) localStorage.setItem(key!, JSON.stringify({ selected: fighter }));
      } catch {
        /* storage unavailable */
      }
    },
    [PROFILE_KEY, id],
  );
}

/** From the lobby: FIGHTERS → card → SELECT → back → back, i.e. the real UI path (ends on the lobby). */
export async function selectFighterViaUi(page: Page, id: FighterId) {
  await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fighters')).toBeVisible();
  await page.locator(`.fcard[data-fighter="${id}"]`).tap();
  await expect(page.locator('.detail-name')).toHaveText(NAMES[id]);
  const select = page.locator('.btn-select');
  if ((await select.innerText()).trim() !== '선택됨') await select.tap();
  await expect(select).toHaveText('선택됨');
  await page.locator('.detail .btn-back').tap();
  await expect(page.locator('.fighters')).toBeVisible();
  await page.locator('.fighters .btn-back').tap();
  await expect(page.locator('.lobby')).toBeVisible();
  await expect(page.locator('.nameplate .np-name')).toHaveText(NAMES[id]);
}

/** Load `/?qa`, go to the lobby with `fighter` selected (seeded storage), tap PLAY and wait for the battle loop. */
export async function openBattle(page: Page, fighter: FighterId = 'rivet') {
  if (fighter !== 'rivet') await seedSelectedFighter(page, fighter);
  await page.goto('/?qa');
  await tapToLobby(page);
  await expect(page.locator('.nameplate .np-name')).toHaveText(NAMES[fighter]);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, fighter);
}

/** Battle screen shown, session exposed, sim ticking, HUD drawn; installs the event/trace recorder. */
export async function waitBattleReady(page: Page, fighter: FighterId) {
  await expect(page.locator('.battle')).toBeVisible();
  await expect(page.locator('#app')).toHaveAttribute('data-bg', 'battle');
  await page.waitForFunction(
    (id) => {
      const b = (window as QaWindow).__fgBattle;
      return !!b && b.player.fighterId === id && b.sim.tick >= 2;
    },
    fighter,
    { timeout: 20_000 },
  );
  await installRecorder(page);
  await expect(page.locator('.ub.is-me .ub-bar')).toBeVisible();
}

/**
 * Wrap `sim.step` (observe only) so every tick's events and a compact player trace are kept in `window.__qa`.
 * The session still receives the same event array, so `session.onEvents` (HUD, sfx) is untouched.
 */
export async function installRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as QaWindow;
    const b = w.__fgBattle!;
    const sim = b.sim as unknown as { step: (i: unknown) => SimEvent[] } & BattleSession['sim'];
    const qa: QaRecorder = { events: [], trace: [] };
    w.__qa = qa;
    const orig = sim.step;
    sim.step = function (this: unknown, inputs: unknown) {
      const ev = orig.call(this, inputs as never);
      const t = sim.tick;
      for (const e of ev) qa.events.push({ ...e, tick: t } as QaEvent);
      const p = b.player;
      qa.trace.push({
        tick: t,
        x: p.pos.x,
        y: p.pos.y,
        action: p.action ? p.action.kind : null,
        alive: p.alive,
        hp: p.hp,
        ammo: p.ammo,
        charge: p.superCharge,
        lobs: sim.lobs.length,
        shots: sim.projectiles.filter((s) => s.ownerId === b.playerId).length,
      });
      return ev;
    };
  });
}

export async function player(page: Page): Promise<PlayerState> {
  return page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    const p = b.player;
    return {
      tick: b.sim.tick,
      id: p.id,
      fighterId: p.fighterId,
      pos: { ...p.pos },
      facing: p.facing,
      hp: p.hp,
      maxHp: p.maxHp,
      ammo: p.ammo,
      superCharge: p.superCharge,
      alive: p.alive,
      action: p.action ? p.action.kind : null,
      move: { ...b.controls.move },
    };
  });
}

export const simTick = (page: Page) => page.evaluate(() => (window as QaWindow).__fgBattle!.sim.tick);

/** Wait until the sim has advanced `n` more ticks. */
export async function waitTicks(page: Page, n: number, timeout = 30_000) {
  const start = await simTick(page);
  await page.waitForFunction((t) => (window as QaWindow).__fgBattle!.sim.tick >= t, start + n, { timeout });
}

/** Index to pass as `since` so only events after "now" are matched. */
export const eventMark = (page: Page) => page.evaluate(() => (window as QaWindow).__qa!.events.length);

export async function events<T extends EventType>(page: Page, since: number, type: T): Promise<Ev<T>[]>;
export async function events(page: Page, since?: number): Promise<QaEvent[]>;
export async function events(page: Page, since = 0, type?: EventType): Promise<QaEvent[]> {
  return page.evaluate(
    ([from, t]) => (window as QaWindow).__qa!.events.slice(from as number).filter((e) => !t || e.type === t),
    [since, type ?? null] as const,
  );
}

export async function trace(page: Page): Promise<TraceRow[]> {
  return page.evaluate(() => (window as QaWindow).__qa!.trace.slice());
}

/**
 * Wait for the first recorded event (index ≥ since) whose fields include `match`.
 * Special value '$player' in match is replaced by the player's entity id.
 */
export async function waitForEvent<T extends EventType>(page: Page, match: Match<T>, since = 0, timeout = 30_000): Promise<Ev<T>> {
  const h = await page.waitForFunction(
    ([m, from]) => {
      const w = window as QaWindow;
      const pid = w.__fgBattle!.playerId;
      const want = Object.entries(m as Record<string, unknown>).map(([k, v]) => [k, v === '$player' ? pid : v] as const);
      return (
        w.__qa!.events.slice(from as number).find((e) => want.every(([k, v]) => (e as unknown as Record<string, unknown>)[k] === v)) ??
        null
      );
    },
    [match, since] as const,
    { timeout },
  );
  return (await h.jsonValue()) as Ev<T>;
}

/** Make sure no event matching `match` arrives during the next `ticks` sim ticks. */
export async function expectNoEvent<T extends EventType>(page: Page, match: Match<T>, since: number, ticks = 12) {
  await waitTicks(page, ticks);
  const pid = await page.evaluate(() => (window as QaWindow).__fgBattle!.playerId);
  const got = (await events(page, since)).filter((e) =>
    Object.entries(match).every(([k, v]) => (e as unknown as Record<string, unknown>)[k] === (v === '$player' ? pid : v)),
  );
  expect(got, `no ${JSON.stringify(match)} event`).toEqual([]);
}

/** Test lever: move the player to a free floor tile centre (between ticks). */
export async function teleport(page: Page, x: number, y: number) {
  await page.evaluate(
    ([px, py]) => {
      const p = (window as QaWindow).__fgBattle!.player;
      p.pos = { x: px!, y: py! };
    },
    [x, y],
  );
  await waitTicks(page, 2);
}

export async function setSuperCharge(page: Page, k: number) {
  await page.evaluate((v) => {
    (window as QaWindow).__fgBattle!.player.superCharge = v;
  }, k);
}

/** Wait until the player has stood still (no action, full ammo) — clean start for attack tests. */
export async function waitFullAmmo(page: Page) {
  await page.waitForFunction(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    return p.alive && !p.action && p.ammo >= p.maxAmmo;
  });
}

/** View's current aim indicator (BattleView private state, read at runtime). */
export async function aimState(page: Page): Promise<{ aim: { which: string; aim: Vec2 } | null; shapes: string[] }> {
  return page.evaluate(() => {
    const v = (window as QaWindow).__fgBattle!.view as unknown as {
      aim: { which: string; aim: Vec2 } | null;
      aimShapes: Map<string, { visible: boolean }>;
    };
    return {
      aim: v.aim ? { which: v.aim.which, aim: { ...v.aim.aim } } : null,
      shapes: [...v.aimShapes.entries()].filter(([, o]) => o.visible).map(([k]) => k),
    };
  });
}

/** Design-px position of a plane point (as BattleView projects it for the HUD). */
export async function toDesign(page: Page, p: Vec2, height = 0) {
  return page.evaluate(
    ([pt, h]) => (window as QaWindow).__fgBattle!.view.toDesign(pt as Vec2, h as number),
    [p, height] as const,
  );
}

/** Wait until the follow camera has settled on the player (two frames give the same projection). */
export async function waitCameraSettled(page: Page) {
  let last = '';
  await expect
    .poll(
      async () => {
        const d = await page.evaluate(() => {
          const b = (window as QaWindow).__fgBattle!;
          const at = b.view.toDesign(b.player.pos, 0);
          return `${at.x.toFixed(0)},${at.y.toFixed(0)}`;
        });
        const same = d === last;
        last = d;
        return same;
      },
      { message: 'camera settled on the player', intervals: [250], timeout: 20_000 },
    )
    .toBe(true);
}

/**
 * Wait until the stage canvas has issued at least `min` WebGL draw calls (wraps the context's draw methods,
 * then restores them), giving up after `maxMs`. Returns the count. swiftshader sometimes stalls ~1 s between
 * frames, so give a generous deadline rather than sampling a fixed short window.
 */
export async function drawCallsWithin(page: Page, maxMs: number, min = 1): Promise<number> {
  return page.evaluate(
    async ([dur, need]) => {
      const c = document.getElementById('scene') as HTMLCanvasElement;
      const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as unknown as Record<string, (...a: unknown[]) => unknown>;
      let n = 0;
      const names = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'];
      for (const k of names) {
        const f = gl[k];
        if (typeof f !== 'function') continue;
        gl[k] = function (this: unknown, ...a: unknown[]) {
          n++;
          return f.apply(this, a);
        };
      }
      const t0 = performance.now();
      while (n < need! && performance.now() - t0 < dur!) await new Promise((r) => setTimeout(r, 50));
      for (const k of names) delete gl[k];
      return n;
    },
    [maxMs, min],
  );
}

/**
 * Real touch input through CDP (Input.dispatchTouchEvent), so Chromium produces genuine touch + pointer
 * events (pointerType 'touch', implicit capture, multi-touch). Coordinates are CSS px.
 * Note: pointermove is rAF-aligned, so poll the resulting state after `move`.
 */
export class Fingers {
  private readonly pts = new Map<number, Vec2>();
  private constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
  ) {}

  static async create(page: Page) {
    return new Fingers(page, await page.context().newCDPSession(page));
  }

  private list() {
    return [...this.pts].map(([id, p]) => ({ id, x: p.x, y: p.y }));
  }

  /**
   * Chromium dispatches pointermove aligned to animation frames (and coalesces it), so wait two frames
   * after the last move: by then the page has seen the finger's final position.
   */
  private frames() {
    return this.page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  }

  async down(id: number, x: number, y: number) {
    this.pts.set(id, { x, y });
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this.list() });
  }

  /** Move finger `id` to (x, y) in `steps` equal touchMove events, then let the page process them. */
  async move(id: number, x: number, y: number, steps = 4) {
    const from = this.pts.get(id);
    if (!from) throw new Error(`finger ${id} is not down`);
    for (let i = 1; i <= steps; i++) {
      this.pts.set(id, { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps });
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this.list() });
    }
    await this.frames();
  }

  /** Lift only finger `id` (touchEnd carrying just that point). */
  async up(id: number) {
    const p = this.pts.get(id);
    if (!p) return;
    this.pts.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x: p.x, y: p.y }] });
  }

  async tap(id: number, x: number, y: number) {
    await this.down(id, x, y);
    await this.up(id);
  }

  async dispose() {
    for (const id of [...this.pts.keys()]) await this.up(id);
    await this.cdp.detach().catch(() => {});
  }
}

/** translate3d(x, y, …) of an element's inline transform → [x, y] */
export async function translateOf(page: Page, selector: string): Promise<[number, number]> {
  const t = await page.locator(selector).first().evaluate((e: HTMLElement) => e.style.transform);
  const m = /translate3d\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(t);
  if (!m) throw new Error(`no translate3d on ${selector}: "${t}"`);
  return [Number(m[1]), Number(m[2])];
}

export const angleClose = (a: number, b: number, tol = 0.02) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) <= tol;

type PumpWindow = QaWindow & { __pump(ms: number): void };

/**
 * 렌더 루프를 손으로 돌린다: 부른 뒤에는 pump(ms)만큼만 시간이 흐른다. 1초 안에 사라지는 이펙트·숫자를 느린 화면에서도 정확한 순간에 본다.
 * 이후에는 rAF로 확인하는 waitForEvent·waitTicks를 쓰지 않는다(멈춘다) — pump 뒤에 events()로 읽는다.
 */
export async function takeOver(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as PumpWindow;
    let queue: FrameRequestCallback[] = [];
    let now = -1;
    window.requestAnimationFrame = (cb) => queue.push(cb);
    w.__pump = (ms) => {
      if (now < 0) {
        now = performance.now();
        performance.now = () => now; // HUD는 이 시계를 직접 읽는다
      }
      for (let left = ms; left > 0; left -= 33.4) {
        now += 33.4;
        const run = queue;
        queue = [];
        for (const cb of run) cb(now);
      }
    };
  });
  // 이미 예약된 진짜 프레임이 새 대기열로 옮겨 오게 한다
  await page.waitForTimeout(400);
  await pump(page, 100);
}
export const pump = (page: Page, ms: number) => page.evaluate((m) => (window as unknown as PumpWindow).__pump(m), ms);
