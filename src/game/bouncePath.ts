import { PROJECTILE_RADIUS, SUPER_PROJECTILE_RADIUS } from './rules';
import { reflectOffWalls } from './sim';
import type { Vec2 } from './types';
import { sweepCircle, type Grid } from './world';

export interface BouncePathOpts {
  /** 기본 최대 사거리(타일) */
  range: number;
  /** 벽 반사 반지름(타일). sim의 wallRadius ?? radius와 맞춘다 */
  radius: number;
  /** 벽에 튕길 수 있는 최대 횟수 */
  bounces: number;
  /** 튕길 때마다 남은 거리에 더하는 타일 수(PRISM 평타) */
  bounceRange?: number;
  /** bounceRange로 늘어나는 사거리 누적 상한(타일) */
  bounceRangeMax?: number;
  /** 표시용 총 비행 거리 상한(SLUGGER 36칸 → 12칸 등). 없으면 제한 없음 */
  maxDisplayRange?: number;
}

/**
 * 데이터(AttackDef / SuperDef)에서 벽 반사 판정에 쓰는 반지름을 구한다.
 * sim의 spawnProjectile(wallRadius ?? radius) 규칙과 동일.
 */
export function bounceWallRadius(projectileRadius: number | undefined, isSuper: boolean): number {
  const base = projectileRadius ?? (isSuper ? SUPER_PROJECTILE_RADIUS : PROJECTILE_RADIUS);
  if (!isSuper && base > PROJECTILE_RADIUS + 1e-6) return Math.min(PROJECTILE_RADIUS, base);
  return base;
}

/**
 * 벽에 튕기는 투사체(PRISM 평타·궁극기, SLUGGER 궁극기 등)의 예상 경로 꼭짓점 목록을 계산한다.
 * sim의 stepProjectile(sweepCircle + reflectOffWalls + bounceRange/bounceRangeMax)과 같은 식을 쓴다.
 */
export function traceBouncePath(grid: Grid, origin: Vec2, dir: number, opts: BouncePathOpts): Vec2[] {
  const points: Vec2[] = [{ x: origin.x, y: origin.y }];
  let pos: Vec2 = { x: origin.x, y: origin.y };
  let vel: Vec2 = { x: Math.cos(dir), y: Math.sin(dir) };
  let remaining = opts.range;
  let bounces = opts.bounces;
  let bounceBonus = 0;
  let shown = 0;
  const maxShow = opts.maxDisplayRange ?? Infinity;
  const r = opts.radius;

  for (let iter = 0; iter <= opts.bounces + 2 && remaining > 1e-3 && shown < maxShow - 1e-4; iter++) {
    const step = Math.min(remaining, maxShow - shown);
    const to: Vec2 = { x: pos.x + vel.x * step, y: pos.y + vel.y * step };
    const sweep = sweepCircle(grid, pos, to, r, {});
    if (!sweep.hit) {
      points.push(to);
      break;
    }
    const traveled = Math.hypot(sweep.point.x - pos.x, sweep.point.y - pos.y);
    if (traveled > 1e-4) points.push({ x: sweep.point.x, y: sweep.point.y });
    pos = { x: sweep.point.x, y: sweep.point.y };
    remaining -= traveled;
    shown += traveled;
    if (bounces > 0 && remaining > 1e-3 && shown < maxShow - 1e-4) {
      vel = reflectOffWalls(grid, pos, vel, r);
      bounces--;
      if (opts.bounceRange) {
        const room =
          opts.bounceRangeMax === undefined
            ? opts.bounceRange
            : Math.max(0, Math.min(opts.bounceRange, opts.bounceRangeMax - bounceBonus));
        remaining += room;
        bounceBonus += room;
      }
      if (traveled <= 1e-5 && iter > 0) break;
      continue;
    }
    break;
  }
  return points;
}
