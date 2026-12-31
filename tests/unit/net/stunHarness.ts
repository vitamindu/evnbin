import { getFighter } from '../../../src/data/fighters';
import { openRun, runOnline } from './dashHarness';
import type { Fighter, Unit } from '../../../src/game/types';

export const STUN_SEC = getFighter('velika').hookKit!.stunSec;

/** 스틱을 계속 잡은 채 돌진에 기절하고 평타를 연달아 맞는 장면. turn = 기절부터 틱마다 스틱이 도는 각도(라디안) */
export function measureStun(latencyMs: number, turn: number, kind: 'stun' | 'root' = 'stun') {
  const { spot, dir } = openRun(8);
  const at = 30;
  const end = at + Math.round(STUN_SEC * 30);
  const hold = { fromMs: 0, toMs: 9999, vec: { x: Math.cos(dir), y: Math.sin(dir) } };
  const view: { tick: number; facing: number; moving: boolean }[] = [];
  const r = runOnline({
    fighter: 'rivet',
    latencyMs,
    durationMs: 2300,
    script: [],
    hold,
    setup: (_m, me, foe) => {
      me.pos = { ...spot };
      me.maxHp = me.hp = 30000;
      foe.pos = { x: 1.5, y: 1.5 };
    },
    onFrame: (s, tick) => {
      const u = s.player as Fighter;
      view.push({ tick, facing: u.facing, moving: u.moving });
    },
    beforeServerTick: (m, me) => {
      const t = m.sim.tick;
      const sim = m.sim as unknown as { stunUnit(u: Unit, sec: number): void; damage(u: Unit, n: number, by: number, sup: boolean): number };
      const foe = m.sim.units[1]!;
      if (t === at) {
        if (kind === 'stun') sim.stunUnit(me, STUN_SEC);
        else me.rootedUntilTick = t + Math.round(STUN_SEC * 30);
      }
      if (t === at || t === at + 4 || t === at + 12) sim.damage(me, 500, foe.id, false);
      const a = dir + Math.max(0, t - at) * turn;
      hold.vec = { x: Math.cos(a), y: Math.sin(a) };
    },
  });
  // 기절 소식이 닿고(지연 + 여유 3틱) 보정이 가라앉은 뒤부터, 끝나기 전(입력이 앞서 나가는 왕복 지연만큼)까지
  const lag = Math.ceil((latencyMs / 1000) * 30);
  const inside = (t: number) => t > at + lag + 3 && t < end - 2 * lag - 3;
  const dist = (i: number) => Math.hypot(r.frames[i]!.shown.x - r.frames[i - 1]!.shown.x, r.frames[i]!.shown.y - r.frames[i - 1]!.shown.y);
  let slide = 0;
  let maxStep = 0;
  let back = 0;
  let best = -Infinity;
  let turned = 0;
  let running = 0;
  let face: number | null = null;
  for (let i = 1; i < r.frames.length; i++) {
    const f = r.frames[i]!;
    if (f.serverTick <= at) continue;
    maxStep = Math.max(maxStep, dist(i));
    const along = (f.shown.x - spot.x) * Math.cos(dir) + (f.shown.y - spot.y) * Math.sin(dir);
    best = Math.max(best, along);
    back = Math.max(back, best - along);
    if (inside(f.serverTick)) slide += dist(i);
  }
  for (const v of view) {
    if (!inside(v.tick)) continue;
    if (v.moving) running++;
    face ??= v.facing;
    turned = Math.max(turned, Math.abs(v.facing - face));
  }
  const n = (x: number) => +x.toFixed(3);
  return { slide: n(slide), back: n(back), maxStep: n(maxStep), turned: n(turned), running };
}
