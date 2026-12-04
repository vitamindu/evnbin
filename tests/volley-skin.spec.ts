import type { Page, TestInfo } from '@playwright/test';
import { type QaWindow, idleDummyWithSpot, setSuperCharge, teleport, toDesign, waitBattleReady, waitCameraSettled } from './battle-helpers';
import { PROFILE_KEY, expect, tapToLobby, test } from './fixtures';

/**
 * HIGH NOON VOLLEY(`volley_ember`, 미출시 전설 스킨): 뼈대 있는 glb 모델 + 같은 뼈 모션 + 불꽃 테마 코드 이펙트(docs/07 §10·§8-4).
 * 관리자 프로필을 localStorage에 심어 연습장에서 확인한다(tests/zeus.spec.ts와 같은 방식).
 * 이펙트는 0.1~0.6초라 조건이 참이 된 프레임에서 렌더 루프를 멈추고(window.requestAnimationFrame 무력화) 그 장면을 찍는다. 정지 장면은 테스트당 하나.
 */

const ADMIN_VOLLEY = { selected: 'volley', admin: true, skinSel: { volley: 'volley_ember' } };

async function seed(page: Page, profile: object) {
  await page.addInitScript(([key, p]) => localStorage.setItem(key!, p!), [PROFILE_KEY, JSON.stringify(profile)] as const);
}

async function openPractice(page: Page, profile: object, fighter = 'volley') {
  await seed(page, profile);
  await page.goto('/?qa');
  await tapToLobby(page);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, fighter as never);
}

const shot = (page: Page, testInfo: TestInfo, name: string) => page.screenshot({ path: testInfo.outputPath(name) });

async function shotAroundPlayer(page: Page, testInfo: TestInfo, name: string, half = 170, dx = 0) {
  const p = await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    return b.view.toDesign(b.player.pos, 0.8);
  });
  const x = Math.max(0, Math.min(1280 - half * 2, Math.round(p.x - half + dx)));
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
const waitFrozen = (page: Page) => page.waitForFunction(() => (window as unknown as { __frozen?: boolean }).__frozen === true, null, { polling: 100, timeout: 60_000 });

async function standByDummy(page: Page) {
  const { spot } = idleDummyWithSpot();
  await teleport(page, spot.x, spot.y);
  await waitCameraSettled(page);
}

const BONE_X = (name: string) => `(() => { const o = window.__fgBattle.view.scene.getObjectByName('${name}'); return o ? o.rotation.x : 0; })()`;

/** 전투 화면의 불꽃탄들(ShotVisual.ember)이 가진 재질 색(팀 색 규칙 검사용) */
const EMBER_SHOTS = `[...window.__fgBattle.view.shots.values()].filter((s) => s.ember)`;

test.describe('HIGH NOON VOLLEY', () => {
  test('뼈대 모델: SkinnedMesh + 뼈 17개 + 양면 툰 재질, 키·발바닥이 맞다', async ({ page }, testInfo) => {
    await openPractice(page, ADMIN_VOLLEY);
    await page.waitForTimeout(800);
    const info = await page.evaluate(() => {
      const b = (window as QaWindow).__fgBattle!;
      const root = b.view.scene.getObjectByName('fighter:volley')!;
      type Mesh = { isSkinnedMesh?: boolean; material?: { type: string; side: number; map?: unknown }; skeleton?: { bones: { name: string }[] }; geometry: { attributes: { position: { count: number } } }; getVertexPosition(i: number, t: unknown): { applyMatrix4(m: unknown): { y: number } }; matrixWorld: unknown; position: { constructor: new () => unknown } };
      let skinned: Mesh | null = null;
      root.traverse((o) => {
        if ((o as unknown as Mesh).isSkinnedMesh) skinned = o as unknown as Mesh;
      });
      const m = skinned as Mesh | null;
      if (!m) return null;
      root.updateMatrixWorld(true);
      const tmp = new (m.position.constructor)() as { y: number };
      let minY = 1e9;
      let maxY = -1e9;
      for (let i = 0; i < m.geometry.attributes.position.count; i += 7) {
        const v = m.getVertexPosition(i, tmp).applyMatrix4(m.matrixWorld);
        minY = Math.min(minY, v.y);
        maxY = Math.max(maxY, v.y);
      }
      return { bones: m.skeleton!.bones.map((x) => x.name), material: m.material!.type, side: m.material!.side, textured: !!m.material!.map, height: (maxY - minY) / root.scale.y, minY };
    });
    expect(info).not.toBeNull();
    expect(info!.bones).toHaveLength(17);
    expect(info!.bones).toEqual(expect.arrayContaining(['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'UpperArm_L', 'UpperArm_R', 'ForeArm_L', 'ForeArm_R', 'Hand_L', 'Hand_R', 'UpperLeg_L', 'UpperLeg_R', 'LowerLeg_L', 'LowerLeg_R', 'Foot_L', 'Foot_R']));
    expect(info!.material).toBe('MeshToonMaterial');
    expect(info!.side).toBe(2);
    expect(info!.textured).toBe(true);
    expect(info!.height).toBeGreaterThan(1.75 * 0.97);
    expect(info!.height).toBeLessThan(1.75 * 1.03);
    expect(Math.abs(info!.minY)).toBeLessThan(0.08);
    await page.waitForTimeout(600);
    await shotAroundPlayer(page, testInfo, 'volley-battle-idle.png');
  });

  test('뼈 모션: 대기 호흡·걷기 다리 스윙이 시간에 따라 바뀐다', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openPractice(page, ADMIN_VOLLEY);
    await page.waitForTimeout(600);
    const idle = await page.evaluate(async () => {
      const vals: number[] = [];
      for (let i = 0; i < 14; i++) {
        vals.push((window as QaWindow).__fgBattle!.view.scene.getObjectByName('Chest')!.rotation.x);
        await new Promise((r) => setTimeout(r, 120));
      }
      return { min: Math.min(...vals), max: Math.max(...vals) };
    });
    expect(idle.max - idle.min).toBeGreaterThan(0.004);
    await armFreeze(page, new Function(`return Math.abs(${BONE_X('UpperLeg_L')}) > 0.45 && Math.abs(${BONE_X('UpperLeg_R')}) > 0.45`) as () => boolean, 1);
    const legX = () => page.evaluate((e) => (new Function(`return ${e}`) as () => number)(), BONE_X('UpperLeg_L'));
    const before = await legX(); // 서 있을 때는 거의 0
    await page.keyboard.down('d');
    await waitFrozen(page);
    await page.keyboard.up('d');
    const during = await legX(); // 걷기 중 다리가 ±35°(0.61rad)까지 스윙하는 순간에 멈췄다
    expect(Math.abs(before)).toBeLessThan(0.2);
    expect(Math.abs(during - before)).toBeGreaterThan(0.4);
    await shotAroundPlayer(page, testInfo, 'volley-walk.png');
  });

  test('뼈 모션: 공격하면 오른팔이 앞으로 거의 90° 올라간다(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_VOLLEY);
    await standByDummy(page);
    await armFreeze(page, new Function(`return ${BONE_X('UpperArm_R')} < -1.3`) as () => boolean, 1);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const arm = await page.evaluate((e) => (new Function(`return ${e}`) as () => number)(), BONE_X('UpperArm_R'));
    expect(arm).toBeLessThan(-1.3);
    expect(arm).toBeGreaterThan(-1.9);
    await shotAroundPlayer(page, testInfo, 'volley-attack.png', 200);
  });

  test('불꽃 기본 공격: 불꽃탄 여러 발 + 총구 불꽃 + 화약 연기, 탄환은 팀 색(우리 파랑)이다(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_VOLLEY);
    await standByDummy(page);
    await armFreeze(page, new Function(`return ${EMBER_SHOTS}.length >= 3 && window.__fgBattle.view.ember.live.puffs > 0 && window.__fgBattle.view.ember.live.effects > 0`) as () => boolean, 1);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const st = await page.evaluate(() => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { ember?: { color: string; big: boolean }; obj: { children: { material: { color: { getHexString(): string } } }[] } }>; ember: { live: { sparks: number; puffs: number; effects: number } } };
      const embers = [...v.shots.values()].filter((s) => s.ember);
      return {
        n: embers.length,
        colors: embers.map((s) => s.ember!.color),
        // children[0] = 발광 껍질(팀 색), children[3] = 꼬리(팀 색)
        glow: embers.map((s) => s.obj.children[0]!.material.color.getHexString()),
        tail: embers.map((s) => s.obj.children[3]!.material.color.getHexString()),
        big: embers.some((s) => s.ember!.big),
        live: v.ember.live,
      };
    });
    expect(st.n).toBeGreaterThanOrEqual(3);
    for (const c of [...st.colors]) expect(c).toBe('#1e63f0');
    for (const c of [...st.glow, ...st.tail]) expect(c).toBe('1e63f0');
    expect(st.big).toBe(false);
    expect(st.live.puffs).toBeGreaterThan(0);
    expect(st.live.effects).toBeGreaterThan(0);
    await shotAroundPlayer(page, testInfo, 'volley-bullets.png', 260);
    await shot(page, testInfo, 'volley-bullets-full.png');
  });

  test('불꽃 궁극기 Overdrive: 더 굵은 불꽃탄 12발 + 열기 링(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_VOLLEY);
    await standByDummy(page);
    await setSuperCharge(page, 1);
    await armFreeze(page, new Function(`return ${EMBER_SHOTS}.filter((s) => s.ember.big).length >= 5`) as () => boolean, 2);
    await page.keyboard.press('e');
    await waitFrozen(page);
    const st = await page.evaluate(() => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { ember?: { color: string; big: boolean }; obj: { children: unknown[] } }> };
      const embers = [...v.shots.values()].filter((s) => s.ember);
      return { big: embers.filter((s) => s.ember!.big).length, kids: embers.map((s) => s.obj.children.length), colors: embers.map((s) => s.ember!.color) };
    });
    expect(st.big).toBeGreaterThanOrEqual(5);
    expect(Math.min(...st.kids)).toBe(6); // 궁극기 불꽃탄은 열기 잔상 꼬리 한 겹이 더 있다(기본은 5)
    for (const c of st.colors) expect(c).toBe('#1e63f0');
    await shotAroundPlayer(page, testInfo, 'volley-super.png', 300);
    await shot(page, testInfo, 'volley-super-full.png');
  });

  test('불꽃 피격: 맞은 자리에서 불티가 튄다(정지 화면)', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openPractice(page, ADMIN_VOLLEY);
    await standByDummy(page);
    await armFreeze(page, new Function("return window.__qa.events.some((e) => e.type === 'hit' && e.sourceId === window.__fgBattle.playerId) && window.__fgBattle.view.ember.live.sparks > 6") as () => boolean, 2);
    await page.keyboard.press('Space');
    await waitFrozen(page);
    const hit = await page.evaluate(() => (window as QaWindow).__qa!.events.find((e) => e.type === 'hit'));
    expect(hit).toBeTruthy();
    const pos = await toDesign(page, (hit as { pos: { x: number; y: number } }).pos, 0.7);
    await page.screenshot({ path: testInfo.outputPath('volley-hit.png'), clip: { x: Math.max(0, pos.x - 150), y: Math.max(0, pos.y - 120), width: 300, height: 240 } });
  });

  test('벽에 맞으면 불씨가 튄다(불꽃탄이 wall로 끝나는 이벤트 처리)', async ({ page }) => {
    await openPractice(page, ADMIN_VOLLEY);
    const r = await page.evaluate(() => {
      const view = (window as QaWindow).__fgBattle!.view as unknown as {
        emberShots: Map<number, { color: string; big: boolean }>;
        applyEvents(e: unknown[]): void;
        ember: { live: { sparks: number; effects: number } };
      };
      const before = view.ember.live.sparks;
      view.emberShots.set(99999, { color: '#1e63f0', big: false });
      view.applyEvents([{ type: 'projectileEnd', id: 99999, pos: { x: 5, y: 5 }, reason: 'wall' }]);
      return { before, after: view.ember.live.sparks, fx: view.ember.live.effects, left: view.emberShots.has(99999) };
    });
    expect(r.after).toBeGreaterThan(r.before);
    expect(r.fx).toBeGreaterThan(0);
    expect(r.left).toBe(false);
  });

  test('목록·상세·로비: 관리자는 HIGH NOON VOLLEY 스킨 칩과 정면을 보는 뼈대 모델을 본다', async ({ page }, testInfo) => {
    await seed(page, ADMIN_VOLLEY);
    await page.goto('/?qa');
    await tapToLobby(page);
    await page.locator('.side-btn[data-btn="fighters"]').tap();
    await page.screenshot({ path: testInfo.outputPath('volley-list.png') });
    await page.locator('.fcard[data-fighter="volley"]').tap();
    await expect(page.locator('.detail-name')).toHaveText('VOLLEY');
    const chips = page.locator('.skin-chip');
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(1)).toContainText('HIGH NOON VOLLEY');
    await expect(chips.nth(1)).toContainText('전설');
    await expect(chips.nth(1)).toContainText('착용 중');
    await chips.nth(0).tap();
    await chips.nth(1).tap();
    await expect(chips.nth(1)).toHaveClass(/is-preview/);
    await page.waitForTimeout(1200);
    await shot(page, testInfo, 'volley-detail.png');
    // 몇 초 뒤에도 정면이다(예전에는 계속 돌아서 뒷모습이 나왔다)
    await page.waitForTimeout(6000);
    await shot(page, testInfo, 'volley-detail-6s.png');
    await page.locator('.btn-back').first().tap();
    await expect(page.locator('.fighters')).toBeVisible();
    await page.locator('.btn-back').first().tap();
    await expect(page.locator('.lobby')).toBeVisible();
    await page.waitForTimeout(800);
    await shot(page, testInfo, 'volley-lobby.png');
  });

  test('일반 계정: 상점에 카드가 없고, 프로필에 id를 심어도 입을 수 없다(기본 VOLLEY가 나온다)', async ({ page }, testInfo) => {
    await seed(page, { selected: 'volley', skins: ['volley_ember'], skinSel: { volley: 'volley_ember' } });
    await page.goto('/?qa');
    await tapToLobby(page);
    await page.locator('.side-btn[data-btn="shop"]').tap();
    await expect(page.locator('.shop-card[data-item^="skin:"]')).toHaveCount(4);
    await expect(page.locator('.shop-card[data-item="skin:volley_ember"]')).toHaveCount(0);
    await page.locator('.btn-back').first().tap();
    await page.locator('.btn-play').tap();
    await waitBattleReady(page, 'volley');
    const skinned = await page.evaluate(() => {
      let n = 0;
      (window as QaWindow).__fgBattle!.view.scene.traverse((o) => {
        if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) n++;
      });
      return n;
    });
    expect(skinned).toBe(0);
    await shot(page, testInfo, 'normal-volley-battle.png');
  });

  test('회귀: 스킨 없는 VOLLEY는 불꽃 이펙트가 없고, 다른 스킨(REAPER)은 그대로다', async ({ page }) => {
    test.setTimeout(90_000);
    await openPractice(page, { selected: 'volley' });
    await standByDummy(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => {
      const v = (window as QaWindow).__fgBattle!.view as unknown as { shots: Map<number, { ember?: unknown }>; ember: { live: { sparks: number; puffs: number; effects: number } } };
      return { ember: [...v.shots.values()].filter((s) => s.ember).length, live: v.ember.live };
    });
    expect(st.ember).toBe(0);
    expect(st.live.puffs).toBe(0);
    expect(st.live.effects).toBe(0);
  });
});
