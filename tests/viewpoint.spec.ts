import type { Page } from '@playwright/test';
import { Fingers } from './battle-helpers';
import { expect, test } from './fixtures';

/**
 * 시점 고정: 팀 0이든 팀 1이든 내 팀은 항상 화면 아래쪽(docs/08 §5).
 * 위쪽 팀이면 카메라가 세계를 180° 돌려 보고, 스틱·조준 입력도 화면 기준으로 동작한다.
 * ?fakeonline 가짜 온라인(봇으로 채운 방).
 */
test.describe.configure({ timeout: 150_000 });

type Pt = { x: number; y: number };
interface Probe {
  myTeam: number;
  flipped: boolean;
  me: Pt;
  meWorld: Pt;
  mine: Pt[];
  foes: Pt[];
}

async function signup(page: Page, id: string, nick: string) {
  await page.goto('/?fakeonline&qa');
  await expect(page.locator('.title-tap')).toBeVisible({ timeout: 30_000 });
  await page.locator('.title').tap();
  await expect(page.locator('.login')).not.toHaveClass(/is-checking/);
  await page.locator('.auth-tab').nth(1).tap();
  const inputs = page.locator('.auth-field:not([hidden]) .auth-input');
  await inputs.nth(0).fill(id);
  await inputs.nth(1).fill(nick);
  await inputs.nth(2).fill('secret1');
  await inputs.nth(3).fill('secret1');
  await inputs.nth(3).press('Enter');
  await expect(page.locator('.lobby')).toBeVisible();
}

/** 팀 모드 방을 만들어 봇으로 채우고 시작한다 */
async function startMatch(page: Page, top: boolean, mode: string) {
  await page.locator('.mode-card').tap();
  await page.locator(`.mp-card[data-mode="${mode}"]`).tap();
  await page.locator('.btn-play').tap();
  await page.locator('.hc-create-btn').tap();
  await expect(page.locator('.room')).toBeVisible();
  if (top) await page.locator('.room-switch').tap();
  await page.locator('.room-bots').tap();
  await expect(page.locator('.room-start:not(.is-disabled)')).toBeVisible({ timeout: 15_000 });
  await page.locator('.room-start').tap();
  await page.waitForFunction(() => !!(window as unknown as { __fgBattle?: unknown }).__fgBattle, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
}

/** 화면(설계 좌표) 기준 위치들 */
function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    type U = { id: number; team: number; type: string; pos: Pt; alive: boolean };
    type B = { playerId: number; state: { units: U[] }; view: { flipped: boolean; toDesign(p: Pt): Pt } };
    const b = (window as unknown as { __fgBattle: B }).__fgBattle;
    const me = b.state.units.find((u) => u.id === b.playerId)!;
    const fighters = b.state.units.filter((u) => u.type === 'fighter');
    const scr = (u: U) => b.view.toDesign(u.pos);
    return {
      myTeam: me.team,
      flipped: b.view.flipped,
      me: scr(me),
      meWorld: { ...me.pos },
      mine: fighters.filter((u) => u.team === me.team).map(scr),
      foes: fighters.filter((u) => u.team !== me.team).map(scr),
    };
  });
}


/** 시작 월드 위치 w0에서 내가 화면 기준 (dx, dy) 이상 움직였는지(카메라가 나를 따라가므로 같은 순간의 투영 차이로 잰다) */
function waitScreenMove(page: Page, w0: Pt, axis: 'x' | 'y', sign: 1 | -1) {
  return page.waitForFunction(
    ([w, ax, sg]) => {
      type B = { playerId: number; state: { units: { id: number; pos: Pt }[] }; view: { toDesign(p: Pt): Pt } };
      const b = (window as unknown as { __fgBattle: B }).__fgBattle;
      const me = b.state.units.find((u) => u.id === b.playerId)!;
      const a = b.view.toDesign(w as Pt);
      const c = b.view.toDesign(me.pos);
      const d = (ax === 'x' ? c.x - a.x : c.y - a.y) * (sg as number);
      const o = ax === 'x' ? Math.abs(c.y - a.y) : Math.abs(c.x - a.x);
      return d > 40 && o < d * 0.4;
    },
    [w0, axis, sign] as const,
    { timeout: 20_000 },
  );
}

const avgY = (ps: Pt[]) => ps.reduce((a, p) => a + p.y, 0) / ps.length;

const CASES = [
  { top: false, mode: 'teamfight' },
  { top: true, mode: 'teamfight' },
  { top: true, mode: 'crystal' },
  { top: true, mode: 'ball' },
];

for (const { top, mode } of CASES) {
  test(`viewpoint: my team is at the bottom — team ${top ? 1 : 0}, ${mode}`, async ({ page }, info) => {
    await signup(page, `vp${top ? 1 : 0}${mode}`.slice(0, 12), top ? '위팀' : '아래팀');
    await startMatch(page, top, mode);

    // (a) 내 팀이 화면 아래, 상대가 위
    const a = await probe(page);
    expect(a.myTeam).toBe(top ? 1 : 0);
    expect(a.flipped).toBe(top);
    expect(a.mine.length).toBe(3);
    expect(a.foes.length).toBe(3);
    expect(a.me.y, '내 캐릭터가 상대 평균보다 아래').toBeGreaterThan(avgY(a.foes) + 100);
    expect(avgY(a.mine), '우리 팀 평균이 상대 팀 평균보다 아래').toBeGreaterThan(avgY(a.foes) + 100);
    await page.screenshot({ path: info.outputPath(`viewpoint-${top ? 'team1' : 'team0'}-${mode}.png`) });

    // (d) 팀 링 색: 내 팀 파랑, 상대 빨강(위쪽 팀이어도 같다)
    const rings = await page.evaluate(() => {
      type S = { traverse(f: (o: unknown) => void): void };
      type U = { id: number; team: number };
      const b = (window as unknown as { __fgBattle: { playerId: number; state: { units: U[] }; view: { scene: S } } }).__fgBattle;
      const me = b.state.units.find((u) => u.id === b.playerId)!;
      const out: { team: number; me: boolean; color: string }[] = [];
      b.view.scene.traverse((o) => {
        const m = o as { name?: string; children?: { geometry?: { type: string }; material?: { color: { getHexString(): string } } }[]; userData?: { unitId?: number } };
        if (!m.name?.startsWith('fighter:')) return;
        for (const c of m.children ?? []) {
          if (c.geometry?.type !== 'RingGeometry') continue;
          const u = b.state.units.find((x) => x.id === m.userData?.unitId);
          if (u) out.push({ team: u.team, me: u.id === me.id, color: c.material!.color.getHexString() });
        }
      });
      return { myTeam: me.team, out };
    });
    expect(rings.out.length).toBe(6);
    for (const r of rings.out) expect(r.color).toBe(r.me ? '3ec8ff' : r.team === rings.myTeam ? '4f8bff' : 'ff4f5e');

    // (b) 이동 스틱을 위로 밀면 화면 위쪽으로 간다(실제 터치)
    const fingers = await Fingers.create(page);
    try {
      // (c) (스폰 직후 열린 자리에서 먼저 쏜다)
      // (c) 공격 스틱을 화면 오른쪽으로 끌었다 놓으면 투사체가 화면 오른쪽으로 날아간다
      // 투사체는 금방 사라지므로 짧은 간격으로 표본을 모은다
      await page.evaluate(() => {
        type P = { ownerId: number; pos: Pt };
        type B = { playerId: number; state: { projectiles: P[]; units: { id: number; pos: Pt }[] }; view: { toDesign(p: Pt): Pt } };
        const w = window as unknown as { __vpShots: { dx: number; dy: number }[]; __fgBattle: B };
        w.__vpShots = [];
        setInterval(() => {
          const b = w.__fgBattle;
          const me = b.state.units.find((u) => u.id === b.playerId)!;
          const m = b.view.toDesign(me.pos);
          for (const p of b.state.projectiles) {
            if (p.ownerId !== b.playerId) continue;
            const s = b.view.toDesign(p.pos);
            w.__vpShots.push({ dx: s.x - m.x, dy: s.y - m.y });
          }
        }, 5);
      });
      await fingers.down(3, 1140, 640);
      await fingers.move(3, 1220, 640);
      const aimShown = await page.evaluate(() => {
        const b = (window as unknown as { __fgBattle: { view: { aim: { aim: Pt } | null } } }).__fgBattle;
        return b.view.aim?.aim ?? null;
      });
      expect(aimShown, '조준 표시는 세계 방향(뒤집힌 시점이면 -x)').not.toBeNull();
      expect(aimShown!.x).toBeCloseTo(top ? -1 : 1, 1);
      await fingers.up(3);
      await page.waitForFunction(() => (window as unknown as { __vpShots: unknown[] }).__vpShots.length > 0, null, { timeout: 10_000 });
      const shots = await page.evaluate(() => (window as unknown as { __vpShots: { dx: number; dy: number }[] }).__vpShots);
      const shot = { dx: shots.reduce((a, p) => a + p.dx, 0) / shots.length, dy: shots.reduce((a, p) => a + p.dy, 0) / shots.length };
      expect(shot.dx, '투사체가 화면 오른쪽').toBeGreaterThan(10);
      expect(Math.abs(shot.dy), '수평으로').toBeLessThan(shot.dx);

      // (b) 오른쪽(화면 기준)으로: 스폰 옆 열린 자리에서 먼저
      const b2 = await probe(page);
      await fingers.down(2, 200, 600);
      await fingers.move(2, 280, 600);
      await waitScreenMove(page, b2.meWorld, 'x', 1);
      await fingers.up(2);

      // 위로: 화면 위로 움직였고 옆으로는 거의 안 갔다
      const before = await probe(page);
      await fingers.down(1, 200, 600);
      await fingers.move(1, 200, 520);
      await waitScreenMove(page, before.meWorld, 'y', -1);
      await fingers.up(1);
    } finally {
      await fingers.dispose();
    }
  });
}

test('viewpoint: keyboard moves relative to the screen when flipped', async ({ page }) => {
  await signup(page, 'vpkey', '키보드');
  await startMatch(page, true, 'teamfight');
  const a = await probe(page);
  expect(a.flipped).toBe(true);
  await page.keyboard.down('KeyW');
  await waitScreenMove(page, a.meWorld, 'y', -1);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyD');
  await waitScreenMove(page, (await probe(page)).meWorld, 'x', 1);
  await page.keyboard.up('KeyD');
});
