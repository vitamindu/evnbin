/**
 * 팀별 비공개 정보 필터(서버 권위). Network 담당.
 *
 * SNARE 덫은 적에게 (설치 직후 공개 구간 + 깜빡이는 동안) 말고는 보이면 안 된다. 서버가 보내기 전에 걸러낸다.
 *  - 덫: 보는 팀의 덫은 전부. 상대 팀 덫은 tick <= fadeUntilTick(설치 직후 1초 공개 + 0.5초 페이드)이거나 state === 'blinking'일 때만.
 *    관전/팀 없음(null)은 상대 팀 취급.
 *  - 사건: trapPlaced는 설치한 유닛의 팀에게만. 설치 직후 위치는 어차피 공개라 궁극기 attack은 모두에게 간다.
 *    trapBlink·trapBlast는 모두에게. 공개 구간이 지난 뒤 위치가 새는 사건은 없다(덫이 snap에서 빠질 뿐).
 */
import type { SimEvent, Team, Trap, Unit } from '../src/game/types';

/** 상대 팀에게 이 덫이 보이는가 */
export function enemyCanSee(t: Trap, tick: number): boolean {
  return t.state === 'blinking' || tick <= t.fadeUntilTick;
}

/** viewer 팀이 볼 수 있는 덫 */
export function visibleTraps(traps: readonly Trap[], viewer: Team | null, tick: number): Trap[] {
  return traps.filter((t) => (viewer !== null && t.team === viewer) || enemyCanSee(t, tick));
}

/** viewer 팀에게 보낼 사건(trapPlaced는 설치한 유닛의 팀에게만) */
export function visibleEvents(events: readonly SimEvent[], units: readonly Pick<Unit, 'id' | 'team'>[], viewer: Team | null): readonly SimEvent[] {
  if (!events.some((e) => e.type === 'trapPlaced')) return events;
  return events.filter((e) => e.type !== 'trapPlaced' || (viewer !== null && units.find((u) => u.id === e.unitId)?.team === viewer));
}

/** 이 틱에 팀별로 다른 내용이 있는가(없으면 한 본문을 모두에게) */
export function hasPrivateTraps(traps: readonly Trap[], events: readonly SimEvent[], tick: number): boolean {
  return traps.some((t) => !enemyCanSee(t, tick)) || events.some((e) => e.type === 'trapPlaced');
}
