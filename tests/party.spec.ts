import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * 파티(로비 + 칸·파티 버튼). ?fakeonline 가짜 계정·가짜 친구(모찌·픽셀·주노·탄탄)·가짜 파티:
 * 가짜 친구는 초대를 바로 수락한다. 받은 초대·방 코드는 localStorage(fg.fakeparty.v1)에 넣어 흉내 낸다.
 */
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
const setFakeParty = (page: Page, s: object) =>
  page.evaluate((v) => localStorage.setItem('fg.fakeparty.v1', JSON.stringify(v)), s);

test('invite friends into the + slots, kick, leave', async ({ page }, info) => {
  await signup(page, 'party1', '파티장');
  await expect(page.locator('.party-bar')).toBeHidden();
  await page.locator('.party-slot.slot-left').tap();
  await expect(page.locator('.pi-panel')).toBeVisible();
  await page.locator('.pi-panel .fr-row[data-nickname="모찌"] .pi-invite').tap();
  await expect(page.locator('.party-slot.slot-left')).toHaveClass(/is-filled/);
  await expect(page.locator('.party-slot.slot-left .party-name')).toHaveText('모찌');
  await expect(page.locator('.party-info')).toHaveText('파티 2/3 · 내가 파티장');
  // 파티 버튼으로 한 명 더
  await page.locator('.side-btn[data-btn="party"]').tap();
  await expect(page.locator('.pi-panel .fr-row[data-nickname="모찌"]')).toHaveCount(0);
  await page.locator('.pi-panel .fr-row[data-nickname="픽셀"] .pi-invite').tap();
  await expect(page.locator('.party-slot.slot-right .party-name')).toHaveText('픽셀');
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath('party.png') });
  // 내보내기
  await page.locator('.party-slot.slot-right').tap();
  await page.locator('.party-kick').tap();
  await expect(page.locator('.party-slot.slot-right')).not.toHaveClass(/is-filled/);
  await page.locator('.party-leave').tap();
  await expect(page.locator('.party-bar')).toBeHidden();
  await expect(page.locator('.party-slot.is-filled')).toHaveCount(0);
});

test('accept an invite, then follow the leader into the room', async ({ page }) => {
  await signup(page, 'party2', '파티원');
  await setFakeParty(page, { invites: ['픽셀'] });
  await expect(page.locator('.party-invite[data-from="픽셀"]')).toBeVisible({ timeout: 8000 });
  await page.locator('.party-invite .pv-accept').tap();
  await expect(page.locator('.party-slot.slot-left .party-name')).toHaveText('픽셀');
  await expect(page.locator('.party-slot.slot-left .party-crown')).toBeVisible();
  await expect(page.locator('.party-info')).toHaveText('파티 2/3 · 파티장 픽셀');
  // 파티원은 + 칸으로 초대하지 못한다
  await page.locator('.party-slot.slot-right').tap();
  await expect(page.locator('.toast').last()).toContainText('파티장만');
  // 온라인 모드에서 PLAY → 기다리라는 안내
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await expect(page.locator('.toast').last()).toContainText('파티장이 시작하면');
  await expect(page.locator('.lobby')).toBeVisible();
  // 파티장이 방을 만들면 따라간다
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fg.fakeparty.v1')!);
    s.roomCode = 'PQRS';
    localStorage.setItem('fg.fakeparty.v1', JSON.stringify(s));
  });
  await expect(page.locator('.online')).toBeVisible({ timeout: 8000 });
});

test('leader: PLAY in an online mode creates the room right away', async ({ page }) => {
  await signup(page, 'party3', '방장');
  await page.locator('.party-slot.slot-left').tap();
  await page.locator('.pi-panel .fr-row[data-nickname="주노"] .pi-invite').tap();
  await expect(page.locator('.party-slot.slot-left .party-name')).toHaveText('주노');
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await expect(page.locator('.room')).toBeVisible({ timeout: 15_000 });
});

test('fighter picker scrolls vertically so bottom-row fighters can be selected', async ({ page }) => {
  await signup(page, 'pickscroll', '선택테스트');
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await expect(page.locator('.hub')).toBeVisible();
  await page.locator('.hc-create-btn').tap();
  await expect(page.locator('.room')).toBeVisible({ timeout: 15_000 });
  await page.locator('.slot.is-me').tap();
  const list = page.locator('.fp-cards');
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 30);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(400); // 드래그 직후 0.35초는 누르기를 무시한다(fighterPicker.ts)
  await page.locator('.fp-card[data-fighter="chainer"]').tap();
  await expect(page.locator('.fp-panel')).toHaveCount(0);
  await expect(page.locator('.slot.is-me .slot-sub')).toHaveText('CHAINER');
});

test('room: invite a friend from the list (no room code on screen), friend joins', async ({ page }, info) => {
  await signup(page, 'roominv', '방장님');
  await page.evaluate(() => localStorage.setItem('fg.fakeroominvites.v1', JSON.stringify(['주노'])));
  // 받은 방 초대는 로비 위에도 뜬다
  await expect(page.locator('.room-invites .room-invite[data-from="주노"]')).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: info.outputPath('banner.png') });
  await page.locator('.mode-card').tap();
  await page.locator('.mp-card[data-mode="teamfight"]').tap();
  await page.locator('.btn-play').tap();
  await expect(page.locator('.hub .hub-invite[data-from="주노"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.room-invites .room-invite')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('hub.png') });
  await page.locator('.hub-invite .pv-decline').tap();
  await expect(page.locator('.hub-invite')).toHaveCount(0);
  await page.locator('.hc-create-btn').tap();
  await expect(page.locator('.room')).toBeVisible({ timeout: 15_000 });
  const code = await page.evaluate(() => (window as unknown as { __fgFakeOnline: { room: { code: string } } }).__fgFakeOnline.room.code);
  await expect(page.locator('.room')).not.toContainText(code);
  await page.locator('.room-invite-btn').tap();
  const row = (n: string) => page.locator(`.pi-panel .fr-row[data-nickname="${n}"]`);
  await expect(row('픽셀')).toBeVisible();
  await page.screenshot({ path: info.outputPath('invite.png') });
  await row('주노').locator('.pi-invite').tap();
  await expect(page.locator('.toast').last()).toContainText('접속해 있지 않아요');
  await row('픽셀').locator('.pi-invite').tap();
  await expect(row('픽셀')).toHaveCount(0, { timeout: 8000 }); // 방에 들어오면 목록에서 빠진다
  await page.locator('.pi-panel .btn-close').tap();
  await expect(page.locator('.slot-name', { hasText: '픽셀' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('room.png') });
});

test('accepting a room invite goes straight into the room', async ({ page }) => {
  await signup(page, 'roomacc', '손님');
  await page.evaluate(() => localStorage.setItem('fg.fakeroominvites.v1', JSON.stringify(['픽셀'])));
  await page.locator('.room-invites .pv-accept').tap({ timeout: 10_000 });
  await expect(page.locator('.room')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.room-invites .room-invite')).toHaveCount(0);
});

test('guests are asked to log in', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.title-tap')).toBeVisible({ timeout: 30_000 });
  await page.locator('.title').tap();
  await page.locator('.auth-offline').tap();
  await page.locator('.party-slot.slot-left').tap();
  await expect(page.locator('.toast').last()).toContainText('로그인');
});
