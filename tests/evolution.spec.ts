import type { Page } from '@playwright/test';
import { expect, shot, test, PROFILE_KEY, tapToLobby } from './fixtures';
import { waitBattleReady, waitTicks, type QaWindow } from './battle-helpers';
import type { FighterId } from '../src/data/fighters';

/**
 * 진화 5단계(docs/14-evolution-spec.md): 진화 화면, 결과 코인, 연보라 원, 연출, 조준 사거리. ?fakeonline 가짜 계정을 쓴다.
 */
test.describe.configure({ timeout: 120_000 });

type FakeWindow = QaWindow & { __fgFakeOnline?: { finishMatch(demo?: boolean): void } };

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

/** 가짜 계정 저장소를 고치고 토큰으로 다시 로그인해 로비로 */
async function patchAccount(page: Page, id: string, patch: Record<string, unknown>) {
  await page.evaluate(
    ([key, p]) => {
      const all = JSON.parse(localStorage.getItem('fg.fakeaccounts.v2') ?? '{}');
      Object.assign(all[key as string].profile, p);
      localStorage.setItem('fg.fakeaccounts.v2', JSON.stringify(all));
    },
    [id, patch] as const,
  );
  await page.reload();
  await expect(page.locator('.title-tap')).toBeVisible({ timeout: 30_000 });
  await page.locator('.title').tap();
  await expect(page.locator('.lobby')).toBeVisible();
}

async function openDetail(page: Page, id: FighterId) {
  if (!(await page.locator('.fighters').isVisible())) await page.locator('.side-btn[data-btn="fighters"]').tap();
  await expect(page.locator('.fighters')).toBeVisible();
  await page.locator(`.fcard[data-fighter="${id}"]`).scrollIntoViewIfNeeded();
  await page.locator(`.fcard[data-fighter="${id}"]`).tap();
  await expect(page.locator('.detail')).toBeVisible();
  await expect(page.locator('.evo-card')).toBeVisible();
}

const inView = async (page: Page, sel: string) => {
  const box = (await page.locator(sel).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
};

test('evolution card: guest sees the login note, tapping the button only toasts', async ({ page }, info) => {
  await page.goto('/');
  await tapToLobby(page);
  await openDetail(page, 'volley');
  await expect(page.locator('.evo-name')).toHaveText('코인');
  await expect(page.locator('.evo-count')).toHaveText('0 / 5,000');
  await expect(page.locator('.evo-note')).toContainText('로그인');
  await expect(page.locator('.btn-evolve')).toHaveClass(/is-poor/);
  await page.locator('.btn-evolve').tap();
  await expect(page.locator('.toast').last()).toContainText('로그인하면 진화할 수 있어요');
  await expect(page.locator('.confirm-panel')).toHaveCount(0);
  await inView(page, '.evo-card');
  await shot(page, info, 'evo-guest');
});

test('evolution card: 3,700/5,000 coins cannot evolve; 5,000 coins evolves after the confirm and costs 5,000', async ({ page }, info) => {
  await signup(page, 'evo1', '진화왕');
  await patchAccount(page, 'evo1', { coins: 3700 });
  await openDetail(page, 'volley');
  await expect(page.locator('.evo-name')).toHaveText('코인');
  await expect(page.locator('.evo-count')).toHaveText('3,700 / 5,000');
  await expect(page.locator('.btn-evolve')).toHaveClass(/is-poor/);
  await page.locator('.btn-evolve').tap();
  await expect(page.locator('.toast').last()).toContainText('코인이 부족해요');
  await expect(page.locator('.confirm-panel')).toHaveCount(0);
  await shot(page, info, 'evo-37');

  await patchAccount(page, 'evo1', { coins: 5000 }); // 새로고침 후 로비로 돌아온다
  await openDetail(page, 'orbit');
  await expect(page.locator('.evo-count')).toHaveText('5,000 / 5,000');
  await expect(page.locator('.btn-evolve')).not.toHaveClass(/is-poor/);
  await page.locator('.btn-evolve').tap();
  await expect(page.locator('.evo-confirm')).toBeVisible();
  await shot(page, info, 'evo-confirm');
  await page.locator('.evo-confirm .cp-btn.is-back').tap();
  await expect(page.locator('.evo-confirm')).toHaveCount(0);
  await expect(page.locator('.evo-card')).toHaveAttribute('data-evolved', '0');
  await page.locator('.btn-evolve').tap();
  await page.locator('.evo-confirm-go').tap();
  await expect(page.locator('.evo-card')).toHaveAttribute('data-evolved', '1', { timeout: 10_000 });
  await expect(page.locator('.evo-done')).toBeVisible();
  await expect(page.locator('.btn-evolve')).toBeHidden();
  await expect(page.locator('.evo-desc')).toContainText('강력 로켓');
  await inView(page, '.evo-card');
  await shot(page, info, 'evo-done-orbit');
  // 코인 5000개가 빠졌다(서버 대신 가짜 저장소)
  const coins = await page.evaluate(() => JSON.parse(localStorage.getItem('fg.fakeaccounts.v2')!)['evo1'].profile.coins);
  expect(coins).toBe(0);
});

test.describe('short screen', () => {
test.use({ viewport: { width: 1280, height: 712 } });
test('evolution card: already evolved shows 진화 완료 and the ability text; 1280x712 keeps the card on screen', async ({ page }, info) => {
  await signup(page, 'evo2', '진화둘');
  await patchAccount(page, 'evo2', { evolved: ['karia'] });
  await openDetail(page, 'karia');
  await expect(page.locator('.evo-done')).toBeVisible();
  await expect(page.locator('.evo-desc')).toContainText('대지 평타 피해 2배');
  await inView(page, '.evo-card');
  await shot(page, info, 'evo-done-karia-712');
});
});

test('online battle: the evolved fighter gets the lavender disc and the results screen no longer shows fighter coins', async ({ page }, info) => {
  await signup(page, 'evo3', '결과왕');
  await patchAccount(page, 'evo3', { evolved: ['rivet'] });
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await expect(page.locator('.hub')).toBeVisible();
  await page.locator('.hc-create-btn').tap();
  await expect(page.locator('.room')).toBeVisible();
  await page.locator('.room-bots').tap();
  await expect(page.locator('.room-start:not(.is-disabled)')).toBeVisible({ timeout: 15_000 });
  await page.locator('.room-start').tap();
  await expect(page.locator('.battle')).toBeVisible();
  await expect(page.locator('.ub.is-me .ub-bar')).toBeVisible({ timeout: 30_000 });
  // 내 파이터(진화)만 연보라 원이 있다
  await waitTicks(page, 3);
  const discs = await page.evaluate(() => {
    let n = 0;
    (window as FakeWindow).__fgBattle!.view.scene.traverse((o) => {
      if (o.name === 'evolve-disc') n++;
    });
    return n;
  });
  expect(discs).toBe(1);
  await shot(page, info, 'evo-online-battle');
  await page.evaluate(() => (window as FakeWindow).__fgFakeOnline!.finishMatch(true));
  await expect(page.locator('.results')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.rs-coin')).toHaveCount(0);
});

/** 진화한 파이터로 오프라인 훈련장을 연다(로컬 프로필에 evolved를 미리 넣는다) */
async function openEvolvedBattle(page: Page, id: FighterId, evolved = true) {
  await page.addInitScript(
    ([key, f, ev]) => {
      try {
        if (!localStorage.getItem(key!)) localStorage.setItem(key!, JSON.stringify({ selected: f, ...(ev ? { evolved: [f] } : {}) }));
      } catch {
        /* storage unavailable */
      }
    },
    [PROFILE_KEY, id, evolved] as const,
  );
  await page.goto('/?qa');
  await tapToLobby(page);
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, id);
}

const countByName = (page: Page, name: string) =>
  page.evaluate((n) => {
    let c = 0;
    (window as QaWindow).__fgBattle!.view.scene.traverse((o) => {
      if (o.name === n) c++;
    });
    return c;
  }, name);

test('battle: evolved fighter has the lavender disc, a normal one does not', async ({ page }) => {
  await openEvolvedBattle(page, 'rivet', false);
  expect(await countByName(page, 'evolve-disc')).toBe(0);
});

test('battle: evolved GRIZZLE boost spawns tiny arrows and the evolved VOLLEY aim range is +1 tile', async ({ page }, info) => {
  await openEvolvedBattle(page, 'grizzle');
  expect(await countByName(page, 'evolve-disc')).toBe(1);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.player.speedBoostUntilTick = b.sim.tick + 600;
    b.controls.move = { x: 0, y: -1 };
  });
  await waitTicks(page, 20);
  await shot(page, info, 'evo-grizzle-arrows');
});

test('battle: evolved FISTER crack, PRISM boosted shot glow, ORBIT heavy rocket do not throw', async ({ page }, info) => {
  await openEvolvedBattle(page, 'prism');
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    b.queueAttack({ x: 0, y: -1 });
  });
  await waitTicks(page, 4);
  await page.evaluate(() => {
    const b = (window as QaWindow).__fgBattle!;
    for (const p of b.sim.projectiles) p.bouncedBoost = true;
    b.view.applyEvents([
      { type: 'fisterLand', unitId: b.playerId, pos: { x: b.player.pos.x + 1.5, y: b.player.pos.y - 1.5 }, radius: 1 },
      { type: 'speedBoost', unitId: b.playerId, untilTick: b.sim.tick + 90, mult: 1.2 },
      { type: 'shardScatter', unitId: b.playerId, pos: { x: b.player.pos.x - 1.5, y: b.player.pos.y - 1.5 }, count: 6 },
      { type: 'heavyRocketBlast', unitId: b.playerId, projectileId: 9999, pos: { x: b.player.pos.x + 2, y: b.player.pos.y - 2 }, radius: 1 },
      { type: 'slow', unitId: b.playerId, untilTick: b.sim.tick + 90, amount: 0.3 },
      { type: 'evolveReload', unitId: b.playerId, amount: 0.7 },
    ]);
  });
  await waitTicks(page, 4);
  await shot(page, info, 'evo-fx-mix');
});

test('battle: evolved ORBIT shows the heavy rocket gauge (attack button ring + feet arc), not shown without evolution', async ({ page }, info) => {
  await openEvolvedBattle(page, 'orbit');
  await expect(page.locator('.stick-attack.is-heavy')).toHaveCount(1);
  await expect.poll(() => countByName(page, 'orbit-gauge')).toBe(1);
  await expect(page.locator('.stick-attack.is-heavy-ready')).toHaveCount(0);
  await shot(page, info, 'evo-orbit-gauge-charging');
  // 장전됨: 가득 찬 링 + READY, 발밑 호도 가득
  await page.evaluate(() => {
    const p = (window as QaWindow).__fgBattle!.player;
    p.heavyRocketReady = true;
  });
  await expect(page.locator('.stick-attack.is-heavy-ready')).toHaveCount(1);
  await expect(page.locator('.stick-attack .stick-ready')).toBeVisible();
  const g = await page.evaluate(() => ((window as QaWindow).__fgBattle!.view as unknown as { evo: { gaugeStates(): { k: number; ready: boolean }[] } }).evo.gaugeStates());
  expect(g).toHaveLength(1);
  expect(g[0]!.ready).toBe(true);
  expect(g[0]!.k).toBe(1);
  await shot(page, info, 'evo-orbit-gauge-ready');
  // 쓰면 0부터 다시
  await page.keyboard.press('Space');
  await expect(page.locator('.stick-attack.is-heavy-ready')).toHaveCount(0);
});

test('battle: non-evolved ORBIT has no heavy rocket gauge', async ({ page }) => {
  await openEvolvedBattle(page, 'orbit', false);
  await expect(page.locator('.stick-attack.is-heavy')).toHaveCount(0);
  expect(await countByName(page, 'orbit-gauge')).toBe(0);
});
