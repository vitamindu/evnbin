import type { Page } from '@playwright/test';
import { Fingers, openBattle, setSuperCharge, teleport, waitCameraSettled, idleDummyWithSpot, type QaWindow } from './battle-helpers';
import { expect, test } from './fixtures';
import { FIGHTERS, getFighter, type FighterId } from '../src/data/fighters';

/**
 * 조준 표시 전수 검사(docs/08 §5 "조준 표시 규칙"): 모든 파이터의 기본 공격·궁극기마다
 * 스틱을 끌었을 때(= BattleView.setAim) 화면에 보이는 범위·모양 메시가 실제로 생기는지 본다.
 * "그룹은 보이는데 안에 그려진 게 없는" 경우(예: 새 kind가 aimShape switch에서 빠졌을 때)를 잡으려고
 * 보이는 메시와 그 지오메트리 크기까지 센다.
 */

interface ShapeInfo {
  key: string;
  meshes: number;
  /** 지오메트리 기준 앞쪽 끝(x 최댓값) */
  reach: number;
  /** 지오메트리 기준 옆 반폭(바닥 평면에서 z 방향) */
  half: number;
  kind: string;
}

async function shapeInfo(page: Page, id: FighterId, which: 'attack' | 'super'): Promise<ShapeInfo[]> {
  return page.evaluate(
    ([i, w]) => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as {
        aimShapes: Map<string, { visible: boolean; userData: { kind: string }; traverse: (f: (o: unknown) => void) => void }>;
      };
      const out: ShapeInfo[] = [];
      for (const [key, g] of v.aimShapes) {
        if (!g.visible || !key.startsWith(`${i}|${w}`)) continue;
        let meshes = 0;
        let reach = 0;
        let half = 0;
        g.traverse((o) => {
          const m = o as { isMesh?: boolean; visible: boolean; geometry: { computeBoundingBox: () => void; boundingBox: { max: { x: number; y: number } } | null; attributes: { position?: { count: number } } } };
          if (!m.isMesh || !m.visible || !m.geometry.attributes.position?.count) return;
          m.geometry.computeBoundingBox();
          const bb = m.geometry.boundingBox!;
          meshes++;
          reach = Math.max(reach, bb.max.x);
          half = Math.max(half, bb.max.y);
        });
        out.push({ key, meshes, reach, half, kind: g.userData.kind });
      }
      // VELIKA는 전용 조준 표시(VelikaFx.aimGroup): 보이는 부모 사슬 아래의 보이는 메시를 센다
      if (!out.length && i === 'velika') {
        const root = (window as QaWindow).__fgBattle!.view as unknown as { velika: { aimGroup: { visible: boolean; children: unknown[] } } };
        let meshes = 0;
        let reach = 0;
        let half = 0;
        const walk = (o: unknown) => {
          const n = o as { isMesh?: boolean; visible: boolean; children: unknown[]; geometry: { computeBoundingBox: () => void; boundingBox: { max: { x: number; y: number } } | null; attributes: { position?: { count: number } } } };
          if (!n.visible) return;
          if (n.isMesh && n.geometry.attributes.position?.count) {
            n.geometry.computeBoundingBox();
            meshes++;
            reach = Math.max(reach, n.geometry.boundingBox!.max.x);
            half = Math.max(half, n.geometry.boundingBox!.max.y);
          }
          for (const c of n.children) walk(c);
        };
        walk(root.velika.aimGroup);
        if (meshes) out.push({ key: `${i}|${w}`, meshes, reach, half, kind: 'velika' });
      }
      // 벽에 튕기는 탄(PRISM·SLUGGER)은 꺾이는 경로를 따로 그린다(BattleView.bounceAimGroup): 보이는 선분의 길이·폭
      const bounce = ((window as QaWindow).__fgBattle!.view as unknown as { bounceAimGroup: { visible: boolean }; bounceSegs: { visible: boolean; scale: { x: number; z: number } }[] });
      if (!out.length && bounce.bounceAimGroup.visible) {
        const segs = bounce.bounceSegs.filter((m) => m.visible);
        out.push({ key: `${i}|${w}`, meshes: segs.length, reach: segs.reduce((n, m) => n + m.scale.x, 0), half: Math.max(0, ...segs.map((m) => m.scale.z / 2)), kind: 'bounce' });
      }
      return out;
    },
    [id, which] as const,
  );
}

/** 조준을 띄우고(입력 계층이 지울 수 있어 매번 다시) 보이는 모양 정보를 읽는다 */
async function aimInfo(page: Page, id: FighterId, which: 'attack' | 'super', vec = { x: 0.8, y: 0 }): Promise<ShapeInfo[]> {
  let info: ShapeInfo[] = [];
  await expect
    .poll(
      async () => {
        await page.evaluate(
          ([w, v]) => {
            const b = (window as QaWindow).__fgBattle!;
            b.view.setAim({ unitId: b.playerId, which: w as 'attack' | 'super', aim: v as { x: number; y: number } });
          },
          [which, vec] as const,
        );
        await page.waitForTimeout(150);
        info = await shapeInfo(page, id, which);
        return info.length;
      },
      { message: `${id} ${which}: 조준 모양이 만들어진다`, timeout: 10_000 },
    )
    .toBe(1);
  return info;
}

/** 조준 없이 즉시 발동하는 종류(`which:kind`) */
const INSTANT = new Set(['super:guard', 'super:head', 'super:drum', 'super:cups']);

const ids = FIGHTERS.map((f) => f.id);

for (const id of ids) {
  test(`조준 범위 표시: ${id} 기본 공격·궁극기에 보이는 모양이 있다`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openBattle(page, id);
    const { spot } = idleDummyWithSpot();
    await teleport(page, spot.x, spot.y);
    await waitCameraSettled(page);
    const def = getFighter(id);
    for (const which of ['attack', 'super'] as const) {
      const info = (await aimInfo(page, id, which))[0]!;
      // 즉발 궁극기(BASTION 방패 guard, MITE 머리 head)는 조준이 필요 없다: 버튼을 누르면 바로 발동하므로 조준 모양이 없는 것이 정상
      if (INSTANT.has(`${which}:${def[which].kind}`)) {
        expect(info.meshes, `${id} ${which} (${def[which].kind}) 즉발이라 조준 모양 없음`).toBe(0);
      } else {
        expect(info.meshes, `${id} ${which} (${def[which].kind}) 보이는 메시 수`).toBeGreaterThan(0);
        // 모양이 실제 크기를 가진다: 직선·부채꼴은 앞쪽 끝이 있고, 원은 반지름이 있다
        expect(Math.max(info.reach, info.half), `${id} ${which} 크기`).toBeGreaterThan(0.2);
      }
      await page.screenshot({ path: testInfo.outputPath(`aim-${id}-${which}.png`) });
      await page.evaluate(() => (window as QaWindow).__fgBattle!.view.setAim(null));
    }
  });
}

test('조준 길이: TOTEM 일직선 폭 1.0 · 길이 4.0', async ({ page }) => {
  await openBattle(page, 'totem');
  const i = (await aimInfo(page, 'totem', 'attack'))[0]!;
  expect(i.kind).toBe('burst');
  expect(i.reach).toBeCloseTo(4, 2);
  expect(i.half).toBeCloseTo(0.5, 2); // 폭 1.0
});

test('조준 길이: ORBIT 기본 공격 직선 6.5', async ({ page }) => {
  await openBattle(page, 'orbit');
  const i = (await aimInfo(page, 'orbit', 'attack'))[0]!;
  expect(i.kind).toBe('burst');
  expect(i.reach).toBeCloseTo(6.5, 2);
});

test('조준 길이: SHARD 궁극기 지대 원 반지름 2.2', async ({ page }) => {
  await openBattle(page, 'shard');
  const i = (await aimInfo(page, 'shard', 'super'))[0]!;
  expect(i.kind).toBe('lob'); // zone도 지점 조준이라 lob처럼 움직인다
  expect(i.reach).toBeCloseTo(2.2, 2);
});

test('실제 손가락 입력 경로: SHARD 궁극기 스틱을 끌면 지대 범위가 보인다', async ({ page }) => {
  await openBattle(page, 'shard');
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
  await setSuperCharge(page, 1);
  const fingers = await Fingers.create(page);
  try {
    await fingers.down(1, 1010, 700);
    await fingers.move(1, 1010 - 70, 700, 6);
    await expect
      .poll(async () => (await shapeInfo(page, 'shard', 'super'))[0]?.meshes ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(0);
    await fingers.up(1);
  } finally {
    await fingers.dispose();
  }
});

test('조준 부채꼴: TUNER·BASTION 기본 공격 120도, TUNER 궁극기 치유파 120도 사거리 7', async ({ page }) => {
  for (const [id, which, range] of [['tuner', 'attack', 3.4], ['bastion', 'attack', 2.66], ['tuner', 'super', 7]] as const) {
    expect(getFighter(id)[which].spreadDeg, `${id} ${which} 각도`).toBe(120);
    expect(getFighter(id)[which].range, `${id} ${which} 사거리`).toBe(range);
  }
  await openBattle(page, 'tuner');
  const i = (await aimInfo(page, 'tuner', 'super'))[0]!;
  expect(i.kind).toBe('wave');
  expect(i.reach).toBeCloseTo(7, 2);
  // 120도 부채꼴이라 옆 반폭 = 7 × sin60
  expect(i.half).toBeCloseTo(7 * Math.sin(Math.PI / 3), 1);
});
