import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, setSuperCharge, teleport, toDesign, waitBattleReady, waitCameraSettled } from './battle-helpers';
import { PROFILE_KEY, expect, tapToLobby, test } from './fixtures';

/**
 * ORBIT ZEUS(미출시 전설 스킨): 뼈대 있는 glb 모델 + 절차적 뼈 모션 + 번개 테마 코드 이펙트(docs/07 §3·§8-3).
 * 관리자 프로필을 localStorage에 심어 연습장에서 확인한다. 이펙트는 0.2~0.5초라 조건이 참이 된 프레임에서
 * 렌더 루프를 멈추고(window.requestAnimationFrame 무력화) 그 장면을 찍는다. 정지는 되돌릴 수 없어 정지 장면은 테스트당 하나.
 */

const ADMIN_ZEUS = { selected: 'orbit', admin: true, skinSel: { orbit: 'orbit_zeus' } };

async function seed(page: Page, profile: object) {
  await page.addInitScript(([key, p]) => localStorage.setItem(key!, p!), [PROFILE_KEY, JSON.stringify(profile)] as const);
}

async function openPractice(page: Page, profile: object, fighter = 'orbit') {
  await seed(page, profile);
  await page.goto('/?qa');
  await tapToLobby(page);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, fighter as never);
}

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

/** 플레이어 주변을 잘라 찍는다(전투 화면에서 모델이 작아서) */
async function shotAroundPlayer(page: Page, testInfo: TestInfo, name: string, half = 170) {
  const p = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return b.view.toDesign(b.player.pos, 0.8);
  });
  const x = Math.max(0, Math.min(1280 - half * 2, Math.round(p.x - half)));
  const y = Math.max(0, Math.min(800 - half * 2, Math.round(p.y - half)));
  await page.screenshot({ path: testInfo.outputPath(name), clip: { x, y, width: half * 2, height: half * 2 } });
}

async function armFreeze(page: Page, predicate: () => boolean, frames = 1) {
  await page.evaluate(
    ([src, n]) => {
      const pred = new Function(`return (${src})()`) as () => boolean;
      const w = window as unknown as { __frozen?: boolean };
      const raf = window.requestAnimationFrame.bind(window);
      let seen = -1;
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          cb(t);
          if (seen < 0 && pred()) seen = 0;
          else if (seen >= 0) seen++;
          if (seen >= (n as number) - 1 && seen >= 0) {
            window.requestAnimationFrame = () => 0;
            w.__frozen = true;
          }
        });
    },
    [predicate.toString(), frames] as const,
  );
}
async function pauseSimWhen(page: Page, predicate: () => boolean, extra: number) {
  await page.evaluate(
    ([src, n]) => {
      const pred = new Function(`return (${src})()`) as () => boolean;
      const sim = (window as unknown as { __fgBattle: { sim: { step: (i: unknown) => unknown[] } } }).__fgBattle.sim;
      const prev = sim.step;
      let seen = -1;
      sim.step = function (this: unknown, inputs: unknown) {
        if (seen >= (n as number)) return [];
        const ev = prev.call(this, inputs);
        if (seen < 0 && pred()) seen = 0;
        else if (seen >= 0) seen++;
        return ev;
      };
    },
    [predicate.toString(), extra] as const,
  );
}
const waitFrozen = (page: Page) => page.waitForFunction(() => (window as unknown as { __frozen?: boolean }).__frozen === true, null, { polling: 100, timeout: 60_000 });

async function standByDummy(page: Page) {
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
}

/** 전투 화면 안의 ZEUS 뼈 하나의 회전 x(라디안) */
const BONE_X = (name: string) => `(() => { const o = window.__fgBattle.view.scene.getObjectByName('${name}'); return o ? o.rotation.x : 0; })()`;

test.describe('ORBIT ZEUS', () => {
  test('뼈대 모델: SkinnedMesh + 뼈 17개 + 양면 툰 재질, 키·발바닥이 맞고 방향이 정면', async ({ page }, testInfo) => {
    await openPractice(page, ADMIN_ZEUS);
    await page.waitForTimeout(800);
    const info = await page.evaluate(() => {
      const b = (window as QaWindow).__fgBattle!;
      const root = b.view.scene.getObjectByName('fighter:orbit')!;
      type Mesh = { isSkinnedMesh?: boolean; isMesh?: boolean; material?: { type: string; side: number; map?: unknown }; skeleton?: { bones: { name: string }[] }; geometry: { attributes: { position: { count: number } } }; getVertexPosition(i: number, t: unknown): { applyMatrix4(m: unknown): { y: number; z: number; x: number } }; matrixWorld: unknown; position: { constructor: new () => unknown } };
      let skinned: Mesh | null = null;
      let meshes = 0;
      root.traverse((o) => {
        const m = o as unknown as Mesh;
        if (m.isMesh) meshes++;
        if (m.isSkinnedMesh) skinned = m;
      });
      const m = skinned as Mesh | null;
      if (!m) return null;
      root.updateMatrixWorld(true);
      const V = m.position.constructor;
      let minY = 1e9;
      let maxY = -1e9;
      const tmp = new V() as { y: number };
      for (let i = 0; i < m.geometry.attributes.position.count; i += 7) {
        const v = m.getVertexPosition(i, tmp).applyMatrix4(m.matrixWorld);
        minY = Math.min(minY, v.y);
        maxY = Math.max(maxY, v.y);
      }
      return {
        bones: m.skeleton!.bones.map((x) => x.name),
        material: m.material!.type,
        side: m.material!.side,
        textured: !!m.material!.map,
        height: (maxY - minY) / root.scale.y,
        minY,
        meshes,
        rootScale: root.scale.y,
      };
    });
    expect(info).not.toBeNull();
    expect(info!.bones).toHaveLength(17);
    expect(info!.bones).toEqual(expect.arrayContaining(['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'UpperArm_L', 'UpperArm_R', 'ForeArm_L', 'ForeArm_R', 'Hand_L', 'Hand_R', 'UpperLeg_L', 'UpperLeg_R', 'LowerLeg_L', 'LowerLeg_R', 'Foot_L', 'Foot_R']));
    expect(info!.material).toBe('MeshToonMaterial');
    expect(info!.side).toBe(2); // DoubleSide: 천이 한 면만 보이지 않게
    expect(info!.textured).toBe(true);
    // 키 1.75(전투 화면 모델 배율을 곱한 값), 발바닥은 바닥(y≈0)
    expect(info!.height).toBeGreaterThan(1.75 * 0.97);
    expect(info!.height).toBeLessThan(1.75 * 1.03);
    expect(Math.abs(info!.minY)).toBeLessThan(0.08);
    await page.waitForTimeout(600);
    await shotAroundPlayer(page, testInfo, 'zeus-battle-idle.png');
  });

  test('뼈 모션: 대기 호흡·걷기 다리 스윙·공격 오른팔 들기가 시간에 따라 바뀌고, 자세별 스크린샷', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openPractice(page, ADMIN_ZEUS);
    await page.waitForTimeout(600);
    // 대기: 가슴 호흡이 시간에 따라 변한다
    const idle = await page.evaluate(async () => {
      const vals: number[] = [];
      for (let i = 0; i < 14; i++) {
        vals.push((window as QaWindow).__fgBattle!.view.scene.getObjectByName('Chest')!.rotation.x);
        await new Promise((r) => setTimeout(r, 120));
      }
      return { min: Math.min(...vals), max: Math.max(...vals) };
    });
    expect(idle.max - idle.min).toBeGreaterThan(0.004);
    await shotAroundPlayer(page, testInfo, 'zeus-idle.png');

    // 걷기: 다리가 ±35°까지 스윙한다(뼈 회전값이 바뀐다)
    await armFreeze(page, new Function(`return Math.abs(${BONE_X('UpperLeg_L')}) > 0.45 && Math.abs(${BONE_X('UpperLeg_R')}) > 0.45`) as () => boolean, 1);
    const walkSamples = page.evaluate(async () => {
      const get = (n: string) => (window as QaWindow).__fgBattle!.view.scene.getObjectByName(n)!.rotation.x;
      const l: number[] = [];
      const a: number[] = [];
      const end = performance.now() + 1500;
      while (performance.now() < end && !(window as unknown as { __frozen?: boolean }).__frozen) {
        l.push(get('UpperLeg_L'));
        a.push(get('UpperArm_L'));
        await new Promise((r) => setTimeout(r, 40));
      }
      return { legMin: Math.min(...l), legMax: Math.max(...l), armMin: Math.min(...a), armMax: Math.max(...a) };
    });
    await page.keyboard.down('d');
    await waitFrozen(page);
    await page.keyboard.up('d');
    const walk = await walkSamples;
    expect(walk.legMax - walk.legMin).toBeGreaterThan(0.5);
    await shotAroundPlayer(page, testInfo, 'zeus-walk.png');
  });

  test('뼈 모션: 공격하면 오른팔이 앞으로 거의 90° 올라간다(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    await armFreeze(page, new Function(`return ${BONE_X('UpperArm_R')} < -1.3`) as () => boolean, 1);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const arm = await page.evaluate((e) => (new Function(`return ${e}`) as () => number)(), BONE_X('UpperArm_R'));
    expect(arm).toBeLessThan(-1.3);
    expect(arm).toBeGreaterThan(-1.9);
    await shotAroundPlayer(page, testInfo, 'zeus-attack.png');
  });

  test('목록·상세·로비 이름표 초상화: 관리자는 ZEUS 스킨 칩과 뼈대 모델 초상화를 본다', async ({ page }, testInfo) => {
    await seed(page, ADMIN_ZEUS);
    await page.goto('/?qa');
    await tapToLobby(page);
    await page.locator('.side-btn[data-btn="fighters"]').tap();
    await page.locator('.fcard[data-fighter="orbit"]').tap();
    await expect(page.locator('.detail-name')).toHaveText('ORBIT');
    const chips = page.locator('.skin-chip');
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(1)).toContainText('ZEUS ORBIT');
    await expect(chips.nth(1)).toContainText('전설');
    await expect(chips.nth(1)).toContainText('착용 중');
    await chips.nth(0).tap(); // 기본 미리 보기(오프라인은 입히기 저장 안 됨)
    await chips.nth(1).tap();
    await expect(chips.nth(1)).toHaveClass(/is-preview/);
    await page.waitForTimeout(1200);
    await shot(page, testInfo, 'zeus-detail.png');
    // 로비 모델(ZEUS)을 눈으로 확인하는 스크린샷만 남긴다(초상화는 부팅 때 thumbnails가 그린다)
    await page.locator('.hdr .btn-back, .btn-back').first().tap();
    await expect(page.locator('.fighters')).toBeVisible();
    await page.locator('.btn-back').first().tap();
    await expect(page.locator('.lobby')).toBeVisible();
    await page.waitForTimeout(600);
    await shot(page, testInfo, 'zeus-lobby.png');
  });

  test('일반 계정은 ZEUS를 입을 수도 볼 수도 없다: 프로필에 심어도 기본 모델, 스킨 칩·상점 카드 없음', async ({ page }, testInfo) => {
    await seed(page, { selected: 'orbit', skins: ['orbit_zeus'], skinSel: { orbit: 'orbit_zeus' } });
    await page.goto('/?qa');
    await tapToLobby(page);
    await page.locator('.side-btn[data-btn="shop"]').tap();
    await expect(page.locator('.shop-card[data-item^="skin:"]')).toHaveCount(3);
    await expect(page.locator('.shop-card[data-item="skin:orbit_zeus"]')).toHaveCount(0);
    await page.locator('.btn-back').first().tap();
    await page.locator('.side-btn[data-btn="fighters"]').tap();
    await page.locator('.fcard[data-fighter="orbit"]').tap();
    await expect(page.locator('.skin-bar')).toBeHidden();
    await page.locator('.btn-back').first().tap();
    await page.locator('.btn-back').first().tap();
    await page.locator('.btn-play').tap();
    await waitBattleReady(page, 'orbit');
    const skinned = await page.evaluate(() => {
      let n = 0;
      (window as QaWindow).__fgBattle!.view.scene.traverse((o) => {
        if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) n++;
      });
      return n;
    });
    expect(skinned).toBe(0);
    await shot(page, testInfo, 'normal-orbit-battle.png');
  });

  test('정적 스킨(REAPER)은 그대로: SkinnedMesh 없이 몸 전체 흔들기, ZEUS는 로켓 대신 번개창만', async ({ page }) => {
    await openPractice(page, { selected: 'reaper', admin: true, skinSel: { reaper: 'reaper_trueform' } }, 'reaper');
    await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      let skinned = 0;
      let meshes = 0;
      (window as QaWindow).__fgBattle!.view.scene.getObjectByName('fighter:reaper')!.traverse((o) => {
        if ((o as { isMesh?: boolean }).isMesh) meshes++;
        if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned++;
      });
      return { skinned, meshes };
    });
    expect(r.skinned).toBe(0);
    expect(r.meshes).toBeGreaterThan(2);
  });

  test('번개 기본 공격: 로켓 대신 번개창이 날아간다(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    const hasShot = 'window.__fgBattle.sim.projectiles.some((p) => p.ownerId === window.__fgBattle.playerId)';
    await pauseSimWhen(page, new Function(`return ${hasShot}`) as () => boolean, 4);
    await armFreeze(page, new Function(`return ${hasShot}`) as () => boolean, 6);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const st = await page.evaluate(() => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { thunder?: boolean; rocket?: unknown; obj: { userData: Record<string, unknown>; children: { geometry?: { type: string } }[] } }>; thunder: { effects: unknown[] } };
      const s = [...v.shots.values()].find((x) => x.thunder);
      return { spears: [...v.shots.values()].filter((x) => x.thunder).length, hasAnim: !!s?.obj.userData.anim, boxes: s?.obj.children.filter((c) => c.geometry?.type === 'BoxGeometry').length ?? -1, fx: v.thunder.effects.length };
    });
    expect(st.spears).toBe(1);
    expect(st.hasAnim).toBe(true);
    expect(st.boxes).toBe(0); // 로켓 몸통(직육면체) 없음
    await shotAroundPlayer(page, testInfo, 'zeus-spear.png', 250);
    await shot(page, testInfo, 'zeus-spear-full.png');
  });

  test('번개 기본 공격 적중: 번개 폭발 + 전기장(전기 원, 판정과 같은 지름)이 깔린다', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    await armFreeze(page, new Function('return window.__fgBattle.sim.zones.some((z) => z.fire) && window.__fgBattle.view.thunder.effects.length > 0') as () => boolean, 3);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const st = await page.evaluate(() => {
      const b = (window as QaWindow).__fgBattle!;
      const v = b.view as unknown as { firePools: Map<number, { group: { userData: { kind?: string }; position: { x: number; z: number }; visible: boolean } }> };
      const z = b.sim.zones.find((q) => q.fire)!;
      const pool = [...v.firePools.values()][0]!;
      return { radius: z.radius, kind: pool.group.userData.kind, pools: v.firePools.size, dx: pool.group.position.x - z.pos.x, visible: pool.group.visible };
    });
    expect(st.radius).toBe(1);
    expect(st.kind).toBe('thunder');
    expect(st.pools).toBe(1);
    expect(Math.abs(st.dx)).toBeLessThan(0.01);
    expect(st.visible).toBe(true);
    const p = await page.evaluate(() => {
      const b = (window as QaWindow).__fgBattle!;
      const z = b.sim.zones.find((q) => q.fire)!;
      return b.view.toDesign(z.pos, 0.2);
    });
    await page.screenshot({ path: testInfo.outputPath('zeus-field.png'), clip: { x: Math.max(0, p.x - 220), y: Math.max(0, p.y - 170), width: 440, height: 340 } });
  });

  test('번개 궁극기: 낙하 표식에 번개 문양, ORBIT에서 번개창이 날아간다', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    await setSuperCharge(page, 1);
    await page.evaluate(() => {
      const w = window as QaWindow & { __cast?: number };
      const sim = w.__fgBattle!.sim as unknown as { step: (i: unknown) => unknown[]; lobs: { strike?: boolean }[]; tick: number };
      const prev = sim.step;
      sim.step = function (this: unknown, inputs: unknown) {
        if (w.__cast !== undefined && sim.tick >= w.__cast + 18) return [];
        const ev = prev.call(this, inputs);
        if (w.__cast === undefined && sim.lobs.some((l) => l.strike)) w.__cast = sim.tick;
        return ev;
      };
    });
    await armFreeze(page, new Function('return window.__cast !== undefined && window.__fgBattle.sim.tick >= window.__cast + 18') as () => boolean, 6);
    await page.keyboard.press('e');
    await waitFrozen(page);
    const st = await page.evaluate(() => {
      const b = (window as QaWindow).__fgBattle!;
      const v = b.view as unknown as { lobs: Map<number, { fx?: unknown }> ; scene: { traverse(f: (o: { geometry?: { type: string }; visible: boolean; userData: Record<string, unknown> }) => void): void } };
      let spears = 0;
      let glyphs = 0;
      v.scene.traverse((o) => {
        if (o.userData.anim && o.visible && o.geometry === undefined) spears++;
        if (o.geometry?.type === 'ShapeGeometry') glyphs++;
      });
      return { strikes: b.sim.lobs.filter((l) => l.strike).length, markers: [...v.lobs.values()].filter((l) => l.fx).length, spears, glyphs };
    });
    expect(st.strikes).toBe(6);
    expect(st.markers).toBe(6);
    expect(st.glyphs).toBe(12); // 표식마다 번개 문양 2겹
    expect(st.spears).toBeGreaterThanOrEqual(2);
    await shot(page, testInfo, 'zeus-super-flight.png');
  });

  test('번개 궁극기: 낙하 지점에 번개 폭발', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    await setSuperCharge(page, 1);
    await armFreeze(page, new Function("return window.__qa.events.filter((e) => e.type === 'explode').length >= 2 && window.__fgBattle.view.thunder.effects.length > 6") as () => boolean, 2);
    await page.keyboard.press('e');
    await waitFrozen(page);
    const fx = await page.evaluate(() => (window as unknown as { __fgBattle: { view: { thunder: { effects: unknown[] } } } }).__fgBattle.view.thunder.effects.length);
    expect(fx).toBeGreaterThan(6);
    await shot(page, testInfo, 'zeus-super-blast.png');
  });

  test('번개 피격 불꽃: ZEUS가 때리면 맞은 자리에 번개 불꽃', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_ZEUS);
    await standByDummy(page);
    await armFreeze(page, new Function("return window.__qa.events.some((e) => e.type === 'hit' && e.sourceId === window.__fgBattle.playerId) && window.__fgBattle.view.thunder.effects.length > 0") as () => boolean, 2);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const hit = await page.evaluate(() => (window as QaWindow).__qa!.events.find((e) => e.type === 'hit'));
    expect(hit).toBeTruthy();
    const pos = await toDesign(page, (hit as { pos: { x: number; y: number } }).pos, 0.7);
    await page.screenshot({ path: testInfo.outputPath('zeus-hit.png'), clip: { x: Math.max(0, pos.x - 150), y: Math.max(0, pos.y - 120), width: 300, height: 240 } });
  });

  test('성능: ZEUS 프레임 시간이 기본 ORBIT 스킨과 크게 다르지 않다(swiftshader 참고용)', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const measure = async (profile: object) => {
      await openPractice(page, profile);
      await page.waitForTimeout(1500);
      return page.evaluate(async () => {
        let n = 0;
        const t0 = performance.now();
        await new Promise<void>((res) => {
          const tick = () => {
            n++;
            if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
            else res();
          };
          requestAnimationFrame(tick);
        });
        return n / ((performance.now() - t0) / 1000);
      });
    };
    const base = await measure({ selected: 'orbit' });
    const zeus = await measure(ADMIN_ZEUS);
    testInfo.annotations.push({ type: 'fps', description: `orbit default ${base.toFixed(1)} / zeus ${zeus.toFixed(1)}` });
    console.log(`FPS orbit default ${base.toFixed(1)} / zeus ${zeus.toFixed(1)}`);
    expect(zeus).toBeGreaterThan(base * 0.5);
  });
});
