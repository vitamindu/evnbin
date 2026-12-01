import type { Page } from '@playwright/test';
import { waitBattleReady } from './battle-helpers';
import { expect, test } from './fixtures';

/** 이모지: 마켓(올리기·사기) + 전투 중 말풍선 버튼·선택창·머리 위 표시 2.5초 */
test.describe.configure({ timeout: 120_000 });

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

test('마켓: 올리고(자르기), 무료·유료를 사고, 다이아가 모자라면 못 산다', async ({ page }, info) => {
  await signup(page, 'emo1', '이모왕');
  await page.locator('.side-btn[data-btn="shop"]').tap();
  await page.locator('.shop-emoji-btn').tap();
  await expect(page.locator('.emoji-screen')).toBeVisible();
  await expect(page.locator('.emoji-card')).toHaveCount(2);

  // 무료는 바로 받는다
  const free = page.locator('.emoji-card[data-emoji="eseed2"]');
  await free.locator('.emoji-buy').tap();
  await expect(free).toHaveClass(/is-owned/);
  await expect(free.locator('.emoji-state')).toHaveText('보유 중');

  // 유료(20)는 다이아가 0이라 못 산다
  const paid = page.locator('.emoji-card[data-emoji="eseed1"]');
  await paid.locator('.emoji-buy').tap();
  await expect(paid).not.toHaveClass(/is-owned/);

  // 올리기: 파일 고르기 → 자르기 → 이름·가격
  await page.locator('.emoji-upload-btn').tap();
  await expect(page.locator('.ej-panel')).toBeVisible();
  await page.locator('.ej-panel input[type=file]').setInputFiles('tests/fixtures-avatar.png');
  await expect(page.locator('.ej-hint')).toBeHidden();
  await page.locator('.ej-zoom').fill('2');
  await page.locator('.ej-name').fill('내이모지');
  await page.locator('.ej-price').fill('7');
  await page.screenshot({ path: info.outputPath('emoji-upload.png') });
  await page.locator('.ej-submit').tap();
  await expect(page.locator('.ej-panel')).toHaveCount(0);
  const mine = page.locator('.emoji-card', { hasText: '내이모지' });
  await expect(mine).toHaveCount(1);
  await expect(mine.locator('.emoji-state')).toHaveText('내가 올림');
  await expect(mine.locator('img')).toHaveAttribute('src', /^data:image\//);
  await page.screenshot({ path: info.outputPath('emoji-market.png') });
});

test('전투: 말풍선 버튼 → 선택창(다시 누르면 닫힘) → 이모지가 머리 위에 2.5초 뜬다', async ({ page }, info) => {
  await signup(page, 'emo2', '이모짱');
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'rivet');
  const btn = page.locator('.emoji-btn');
  await expect(btn).toBeVisible();
  // 스킬 버튼(오른쪽 아래 스틱) 오른쪽 위, 작게
  const box = (await btn.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(68);
  expect(box.x).toBeGreaterThan(1100);

  await btn.tap();
  await expect(page.locator('.emoji-picker')).toBeVisible();
  await expect(page.locator('.emoji-cell').first()).toBeVisible();
  await btn.tap();
  await expect(page.locator('.emoji-picker')).toBeHidden();

  await btn.tap();
  // 고르는 순간 → 잠김 → 잠긴 동안 누르면 열리지 않는다. 느린 화면에서도 시간이 새지 않게 한 번에 확인한다
  const res = await page.evaluate(() => {
    const cell = document.querySelectorAll('.emoji-cell')[1]!;
    cell.dispatchEvent(new PointerEvent('pointerup', { pointerId: 8, pointerType: 'touch', bubbles: true, cancelable: true }));
    const b = document.querySelector('.emoji-btn')!;
    b.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, pointerType: 'touch', bubbles: true, cancelable: true }));
    return { pickerHidden: (document.querySelector('.emoji-picker') as HTMLElement).hidden, popCount: document.querySelectorAll('.emoji-pop').length };
  });
  expect(res).toEqual({ pickerHidden: true, popCount: 1 });
  const pop = page.locator('.emoji-pop');
  await expect(pop).toBeVisible();
  const size = (await pop.boundingBox())!;
  expect(size.width).toBeLessThanOrEqual(76);
  // 2.5초 뒤에는 사라진다
  await expect(pop).toHaveCount(0, { timeout: 8000 });

  // 쓰고 나면 버튼이 3초 잠긴다(눌러도 안 열림). 풀리면 다시 쓸 수 있다
  await expect(btn).not.toHaveClass(/is-locked/, { timeout: 8000 });

  // 모양 확인용: 프레임을 멈춰 두고 찍는다(스크린샷이 느려서 그냥 찍으면 이미 사라진다)
  await btn.tap();
  await page.locator('.emoji-cell').nth(0).tap();
  await expect(pop).toBeVisible();
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.screenshot({ path: info.outputPath('emoji-battle.png') });
});

test('전투: 이동 조이스틱을 누른 채(이동 중)로도 이모지를 쓸 수 있다', async ({ page }) => {
  await signup(page, 'emo3', '이모달리기');
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'rivet');
  // 첫 손가락: 왼쪽 아래에서 이동 조이스틱을 잡고 끌고 있다
  await page.evaluate(() => {
    const root = document.querySelector('.battle')!;
    const mk = (type: string, id: number, x: number, y: number, extra: PointerEventInit = {}) =>
      new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, bubbles: true, cancelable: true, ...extra });
    root.dispatchEvent(mk('pointerdown', 1, 150, 650));
    root.dispatchEvent(mk('pointermove', 1, 210, 650));
  });
  // 두 번째 손가락: 말풍선 버튼 → 선택창 → 이모지
  const press = (sel: string, type: string, id: number) =>
    page.evaluate(
      ([s, t, i]) => {
        const e = document.querySelector(s as string)!;
        const r = e.getBoundingClientRect();
        e.dispatchEvent(new PointerEvent(t as string, { pointerId: i as number, pointerType: 'touch', clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
      },
      [sel, type, id] as const,
    );
  await press('.emoji-btn', 'pointerdown', 2);
  await press('.emoji-btn', 'pointerup', 2);
  await expect(page.locator('.emoji-picker')).toBeVisible();
  await press('.emoji-cell:nth-child(3)', 'pointerdown', 3);
  await press('.emoji-cell:nth-child(3)', 'pointerup', 3);
  await expect(page.locator('.emoji-pop')).toBeVisible();
});

test('전투: 이모지 구성 편집(최대 6개, 최소 1개)과 기억', async ({ page }) => {
  await signup(page, 'emo4', '이모편집');
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'rivet');
  const btn = page.locator('.emoji-btn');
  await btn.tap();
  await expect(page.locator('.emoji-cell')).toHaveCount(6);
  await page.locator('.emoji-edit').tap();
  await expect(page.locator('.emoji-title')).toHaveText('이모지 구성 6/6');
  // 6개가 찬 상태에서 일곱 번째는 못 넣는다
  await page.locator('.emoji-cell[data-emoji="b6"]').tap();
  await expect(page.locator('.emoji-cell.is-picked')).toHaveCount(6);
  // 하나 빼고 다른 것을 넣는다
  await page.locator('.emoji-cell[data-emoji="b0"]').tap();
  await page.locator('.emoji-cell[data-emoji="b6"]').tap();
  await expect(page.locator('.emoji-title')).toHaveText('이모지 구성 6/6');
  // 1개만 남을 때까지 빼 본다: 마지막 하나는 못 뺀다
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']) await page.locator(`.emoji-cell[data-emoji="${id}"]`).tap();
  await expect(page.locator('.emoji-title')).toHaveText('이모지 구성 1/6');
  await page.locator('.emoji-cell.is-picked').tap();
  await expect(page.locator('.emoji-title')).toHaveText('이모지 구성 1/6');
  await page.locator('.emoji-cell[data-emoji="b7"]').tap();
  await page.locator('.emoji-edit').tap();
  await expect(page.locator('.emoji-cell')).toHaveCount(2);
  // 기억한다: 새로 들어가도 같은 구성
  await page.reload();
  await expect(page.locator('.title-tap')).toBeVisible({ timeout: 30_000 });
  await page.locator('.title').tap();
  await page.locator('.btn-play').tap();
  await waitBattleReady(page, 'rivet');
  await page.locator('.emoji-btn').tap();
  await expect(page.locator('.emoji-cell')).toHaveCount(2);
});
