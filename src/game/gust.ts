/** gust(DUNE·MIST 평타)의 앞머리 위치. 판정(sim)과 렌더가 같은 식을 쓴다 */
export interface GustMotion {
  speed: number;
  /** 사거리 끝 dist칸은 speed 대신 이 느린 속도로 간다(MIST) */
  crawl?: { dist: number; speed: number };
}

export function gustFront(sec: number, range: number, g: GustMotion): number {
  const fast = g.crawl ? Math.max(0, range - g.crawl.dist) : range;
  const d = g.speed * sec;
  if (d <= fast || !g.crawl) return Math.min(range, d);
  return Math.min(range, fast + (sec - fast / g.speed) * g.crawl.speed);
}

/** 사거리 끝에 닿기까지(초) */
export function gustTravelSec(range: number, g: GustMotion): number {
  if (!g.crawl) return range / g.speed;
  const fast = Math.max(0, range - g.crawl.dist);
  return fast / g.speed + (range - fast) / g.crawl.speed;
}
