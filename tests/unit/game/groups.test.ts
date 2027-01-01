import { describe, expect, it } from 'vitest';
import { FIGHTERS, GROUP_LABEL, hasMobilitySkill } from '../../../src/data/fighters';
import { isTankByHp } from '../../../src/game/sim';

describe('파이터 분류(탱커·딜러·인파이터·서포터·암살자)', () => {
  it('모든 파이터가 네 분류 중 하나를 가진다', () => {
    for (const f of FIGHTERS) expect(Object.keys(GROUP_LABEL), f.id).toContain(f.group);
    expect(GROUP_LABEL).toEqual({ tank: '탱커', dealer: '딜러', fighter: '인파이터', support: '서포터', assassin: '암살자' });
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

  it('CHAINER(난투형)·VELIKA(결투사형)는 인파이터이고 둘 다 이동기가 있다(암살자 아님)', () => {
    const f = (id: string) => FIGHTERS.find((x) => x.id === id)!;
    expect(f('chainer').group).toBe('fighter');
    expect(hasMobilitySkill(f('chainer'))).toBe(true);
    expect(f('velika').group).toBe('fighter');
    expect(hasMobilitySkill(f('velika'))).toBe(true);
  });

  it('SPARK는 딜러(기술자형)이고 이동기가 없다. BASTION은 탱커, TUNER는 서포터', () => {
    const f = (id: string) => FIGHTERS.find((x) => x.id === id)!;
    expect(f('spark').group).toBe('dealer');
    expect(hasMobilitySkill(f('spark'))).toBe(false);
    expect(f('bastion').group).toBe('tank');
    expect(f('tuner').group).toBe('support');
    expect(hasMobilitySkill(f('tuner'))).toBe(false);
  });

  it('분류별 목록(파이터 49명: SKID·GAVEL·BLOT·BAIT·FOLIO·KINGER·MASQUE·BOBBIN·TREMOR·KILN·BELLOWS·BEACON·COG 추가)', () => {
    const by = (g: string) => FIGHTERS.filter((f) => f.group === g).map((f) => f.id);
    expect(by('tank')).toEqual(['boulder', 'grizzle', 'bastion', 'cask', 'tremor', 'kettle']);
    expect(by('dealer')).toEqual(['volley', 'hinako', 'fuse', 'shard', 'prism', 'totem', 'orbit', 'alembic', 'spark', 'snare', 'mite', 'arcade', 'mortar', 'boomer', 'mist', 'flint', 'parcel', 'kiln', 'beacon', 'cog', 'bobbin', 'masque', 'sizzle', 'gavel', 'blot', 'folio']);
    expect(by('fighter')).toEqual(['rivet', 'chainer', 'velika', 'slugger', 'skid']); // CHAINER는 패치로 암살자에서 인파이터로, VELIKA는 새 인파이터(결투사형)
    expect(by('support')).toEqual(['tuner', 'dune', 'volta', 'bellows', 'doze', 'hive', 'rally']);
    expect(by('assassin')).toEqual(['reaper', 'fister', 'karia', 'kinger', 'bait']);
    expect(FIGHTERS).toHaveLength(49);
    expect(new Set(FIGHTERS.map((f) => f.id)).size).toBe(49);
  });

  it('암살자는 이동기가 있고, 근접으로 처치하는 파이터다(REAPER·FISTER·KARIA)', () => {
    const ids = FIGHTERS.filter((f) => f.group === 'assassin').map((f) => f.id);
    expect(ids).toEqual(['reaper', 'fister', 'karia', 'kinger', 'bait']);
    for (const f of FIGHTERS) if (f.group === 'assassin') expect(hasMobilitySkill(f), f.id).toBe(true);
    // 돌진 궁극기가 있어도 탱커(BOULDER·BASTION)는 암살자가 아니다
  });
});
