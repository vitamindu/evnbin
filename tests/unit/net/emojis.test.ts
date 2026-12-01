import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountStore } from '../../../server/accounts';
import { parseClientMsg } from '../../../server/validate';
import { EMOJI_PER_USER_MAX, isBuiltinId } from '../../../src/data/emojis';

const dirs: string[] = [];
const store = () => {
  const d = mkdtempSync(join(tmpdir(), 'fg-emoji-'));
  dirs.push(d);
  return new AccountStore(d, Date.now, () => {});
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'ok';
};
const IMG = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
const gems = (s: AccountStore, key: string, n: number) => {
  (s as unknown as { data: { users: Record<string, { profile: { crystals: number } }> } }).data.users[key]!.profile.crystals = n;
};

describe('이모지 마켓', () => {
  it('올리면 올린 사람은 바로 쓸 수 있고, 남은 사야 쓴다', async () => {
    const s = store();
    await s.signup('seller1', 'secret1', '판매자');
    await s.signup('buyer1', 'secret1', '구매자');
    const id = s.uploadEmoji('seller1', '웃음', 30, IMG);
    expect(s.canUseEmoji('seller1', id)).toBe(true);
    expect(s.canUseEmoji('buyer1', id)).toBe(false);
    expect(s.listEmojis('buyer1')[0]).toMatchObject({ id, price: 30, ownerName: '판매자', mine: false, owned: false });
    expect(s.emojiImage(id)).toBe(IMG);
  });

  it('구매하면 구매자 다이아가 판매자에게 간다', async () => {
    const s = store();
    await s.signup('seller1', 'secret1', '판매자');
    await s.signup('buyer1', 'secret1', '구매자');
    const id = s.uploadEmoji('seller1', '웃음', 30, IMG);
    gems(s, 'buyer1', 50);
    const p = s.buyEmoji('buyer1', id);
    expect(p.crystals).toBe(20);
    expect(s.profile('seller1')!.crystals).toBe(30);
    expect(s.canUseEmoji('buyer1', id)).toBe(true);
    expect(code(() => s.buyEmoji('buyer1', id))).toBe('already_owned');
    expect(code(() => s.buyEmoji('seller1', id))).toBe('already_owned');
  });

  it('다이아가 모자라면 못 산다', async () => {
    const s = store();
    await s.signup('seller1', 'secret1', '판매자');
    await s.signup('buyer1', 'secret1', '구매자');
    const id = s.uploadEmoji('seller1', '비쌈', 30, IMG);
    gems(s, 'buyer1', 29);
    expect(code(() => s.buyEmoji('buyer1', id))).toBe('not_enough_gems');
    expect(s.profile('buyer1')!.crystals).toBe(29);
    expect(s.profile('seller1')!.crystals).toBe(0);
  });

  it('무료(0)는 그냥 받고, 가격 변경·삭제는 올린 사람만', async () => {
    const s = store();
    await s.signup('seller1', 'secret1', '판매자');
    await s.signup('buyer1', 'secret1', '구매자');
    const id = s.uploadEmoji('seller1', '공짜', 0, IMG);
    s.buyEmoji('buyer1', id);
    expect(s.canUseEmoji('buyer1', id)).toBe(true);
    expect(code(() => s.setEmojiPrice('buyer1', id, 5))).toBe('not_allowed');
    s.setEmojiPrice('seller1', id, 5);
    expect(s.listEmojis('seller1')[0]!.price).toBe(5);
    expect(code(() => s.deleteEmoji('buyer1', id))).toBe('not_allowed');
    s.deleteEmoji('seller1', id);
    expect(s.listEmojis('seller1')).toEqual([]);
    expect(s.canUseEmoji('buyer1', id)).toBe(false);
  });

  it('올리기 검사: 이름·가격·이미지 형식, 개수 한도', async () => {
    const s = store();
    await s.signup('seller1', 'secret1', '판매자');
    expect(code(() => s.uploadEmoji('seller1', '', 1, IMG))).toBe('bad_request');
    expect(code(() => s.uploadEmoji('seller1', 'x', -1, IMG))).toBe('bad_request');
    expect(code(() => s.uploadEmoji('seller1', 'x', 1.5, IMG))).toBe('bad_request');
    expect(code(() => s.uploadEmoji('seller1', 'x', 1, 'http://evil/x.png'))).toBe('bad_request');
    expect(code(() => s.uploadEmoji('seller1', 'x', 1, `data:image/webp;base64,${'A'.repeat(31_000)}`))).toBe('bad_request');
    for (let i = 0; i < EMOJI_PER_USER_MAX; i++) s.uploadEmoji('seller1', `e${i}`, 1, IMG);
    expect(code(() => s.uploadEmoji('seller1', 'more', 1, IMG))).toBe('not_allowed');
  });

  it('기본 이모지는 누구나(게스트도) 쓰고, 모르는 id는 못 쓴다', () => {
    const s = store();
    expect(isBuiltinId('b0')).toBe(true);
    expect(isBuiltinId('b99')).toBe(false);
    expect(s.canUseEmoji(null, 'b3')).toBe(true);
    expect(s.canUseEmoji(null, 'eabcdef')).toBe(false);
  });

  it('웹소켓 emoji 메시지 형식', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'emoji', id: 'b2' }))).toEqual({ t: 'emoji', id: 'b2' });
    expect(parseClientMsg(JSON.stringify({ t: 'emoji', id: '../x' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'emoji' }))).toBeNull();
  });
});
