/**
 * 팀별 비공개 정보 필터(서버 권위). Network 담당.
 *
 * SNARE 덫은 적에게 절대 보이면 안 된다. 클라이언트 해킹으로도 못 보게 하려고 서버가 보내기 전에 걸러낸다.
 *  - 덫: 보는 팀의 덫은 전부, 상대 팀의 덫은 state === 'blinking'인 것만(armed·가동 전은 아예 안 보냄). 팀을 모르면(관전) 깜빡이는 것만.
 *  - 사건: trapPlaced는 설치한 유닛의 팀에게만. 같은 틱에 trapPlaced를 낸 유닛의 궁극기 attack 사건(조준 방향이 덫 자리를 드러낸다)도 상대 팀에게는 뺀다.
 *    trapBlink·trapBlast는 모두에게(깜빡이는 순간부터는 공개 정보).
 */
import type { SimEvent, Team, Trap, Unit } from '../src/game/types';

/** viewer 팀이 볼 수 있는 덫(없는 팀/관전이면 깜빡이는 것만) */
export function visibleTraps(traps: readonly Trap[], viewer: Team | null): Trap[] {
  return traps.filter((t) => (viewer !== null && t.team === viewer) || t.state === 'blinking');
}

/** viewer 팀에게 보낼 사건. 비공개가 하나도 없으면 같은 배열을 그대로 돌려준다 */
export function visibleEvents(events: readonly SimEvent[], units: readonly Pick<Unit, 'id' | 'team'>[], viewer: Team | null): readonly SimEvent[] {
  let placers: Set<number> | null = null;
  for (const e of events) if (e.type === 'trapPlaced') (placers ??= new Set()).add(e.unitId);
  if (!placers) return events;
  const teamOf = (id: number): Team | undefined => units.find((u) => u.id === id)?.team;
  const hidden = (unitId: number) => viewer === null || teamOf(unitId) !== viewer;
  return events.filter((e) => {
    if (e.type === 'trapPlaced') return !hidden(e.unitId);
    if (e.type === 'attack' && e.isSuper && placers!.has(e.unitId)) return !hidden(e.unitId);
    return true;
  });
}

/** 이 틱에 팀별로 다른 내용이 있는가(없으면 한 본문을 모두에게) */
export function hasPrivateTraps(traps: readonly Trap[], events: readonly SimEvent[]): boolean {
  return traps.some((t) => t.state !== 'blinking') || events.some((e) => e.type === 'trapPlaced');
}
