import { describe, expect, it } from 'vitest';
import { FIGHTERS, GROUP_LABEL, hasMobilitySkill } from '../../../src/data/fighters';
import { isTankByHp } from '../../../src/game/sim';

describe('파이터 분류(탱커·딜러·인파이터·서포터·암살자)', () => {
  it('모든 파이터가 네 분류 중 하나를 가진다', () => {
    for (const f of FIGHTERS) expect(Object.keys(GROUP_LABEL), f.id).toContain(f.group);
    expect(GROUP_LABEL).toEqual({ tank: '탱커', dealer: '딜러', fighter: '인파이터', support: '서포터', assassin: '암살자' });
    // 폭딜형(세부 역할 암살자형)은 암살자로 분류한다
    for (const f of FIGHTERS) if (f.role === 'assassin') expect(f.group, f.id).toBe('assassin');
  });

  it('탱커 분류는 11레벨 기준 체력 10000 이상(잠수함 패치의 탱커 게이지 규칙)과 같다', () => {
    for (const f of FIGHTERS) expect(f.group === 'tank', f.id).toBe(isTankByHp(f.id));
  });

  it('새 딜러 TOTEM·ORBIT·ALEMBIC은 딜러이고 이동기가 없다', () => {
    for (const id of ['totem', 'orbit', 'alembic'] as const) {
      const f = FIGHTERS.find((x) => x.id === id)!;
      expect(f.group, id).toBe('dealer');
      expect(hasMobilitySkill(f), id).toBe(false);
    }
  });

  it('SPARK는 딜러(기술자형)이고 이동기가 없다. BASTION은 탱커, TUNER는 서포터', () => {
    const f = (id: string) => FIGHTERS.find((x) => x.id === id)!;
    expect(f('spark').group).toBe('dealer');
    expect(hasMobilitySkill(f('spark'))).toBe(false);
    expect(f('bastion').group).toBe('tank');
    expect(f('tuner').group).toBe('support');
    expect(hasMobilitySkill(f('tuner'))).toBe(false);
  });

  it('분류별 목록(파이터 19명): 탱커 3, 딜러 10, 인파이터 1, 서포터 1, 암살자 4', () => {
    const by = (g: string) => FIGHTERS.filter((f) => f.group === g).map((f) => f.id);
    expect(by('tank')).toEqual(['boulder', 'grizzle', 'bastion']);
    expect(by('dealer')).toEqual(['volley', 'hinako', 'fuse', 'shard', 'prism', 'totem', 'orbit', 'alembic', 'spark', 'snare']);
    expect(by('fighter')).toEqual(['rivet']);
    expect(by('support')).toEqual(['tuner']);
    expect(by('assassin')).toEqual(['reaper', 'fister', 'chainer', 'karia']);
    expect(FIGHTERS).toHaveLength(19);
    expect(new Set(FIGHTERS.map((f) => f.id)).size).toBe(19);
  });

  it('암살자는 이동기가 있고, 근접으로 처치하는 파이터다(REAPER·FISTER·CHAINER·KARIA)', () => {
    const ids = FIGHTERS.filter((f) => f.group === 'assassin').map((f) => f.id);
    expect(ids).toEqual(['reaper', 'fister', 'chainer', 'karia']);
    for (const f of FIGHTERS) if (f.group === 'assassin') expect(hasMobilitySkill(f), f.id).toBe(true);
    // 돌진 궁극기가 있어도 탱커(BOULDER·BASTION)는 암살자가 아니다
    for (const f of FIGHTERS) if (f.group === 'tank') expect(f.role, f.id).not.toBe('assassin');
  });
});
