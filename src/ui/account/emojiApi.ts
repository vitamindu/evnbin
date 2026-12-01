import * as real from '../../net/emojis';
import type { EmojiInfo } from '../../net/accountApi';
import { EMOJI_PER_USER_MAX, EMOJI_PRICE_MAX } from '../../data/emojis';
import { fakeNet, getAccount, isFakeAccounts, patchFakeProfile } from './accountApi';

export type { EmojiInfo } from '../../net/accountApi';

/**
 * 이모지 마켓 UI 입구. 진짜는 src/net/emojis.ts. 주소에 ?fakeonline이면 localStorage 가짜(화면 확인·E2E용).
 * 이미지는 id별로 한 번만 받아 기억한다(imageOf).
 */
interface EmojiModule {
  list(): Promise<EmojiInfo[]>;
  upload(name: string, price: number, image: string): Promise<EmojiInfo[]>;
  buy(id: string): Promise<EmojiInfo[]>;
  setPrice(id: string, price: number): Promise<EmojiInfo[]>;
  remove(id: string): Promise<EmojiInfo[]>;
  image(id: string): Promise<string>;
}

const err = (code: string): never => {
  throw Object.assign(new Error(code), { code });
};

/** 가짜 서버용 작은 SVG 그림(서버에서 받은 것처럼 data URL) */
const svg = (bg: string, face: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="${bg}" stroke="#222" stroke-width="5"/><text x="48" y="64" font-size="48" text-anchor="middle">${face}</text></svg>`,
  )}`;

interface FakeRow extends EmojiInfo {
  image: string;
  ownerKey: string;
}
const FAKE_KEY = 'fg.fakeemojis.v1';
const SEED: FakeRow[] = [
  { id: 'eseed1', name: '반짝', price: 20, ownerName: '모찌', ownerKey: '모찌', mine: false, owned: false, image: svg('#ffe27a', '✨') },
  { id: 'eseed2', name: '공짜냥', price: 0, ownerName: '픽셀', ownerKey: '픽셀', mine: false, owned: false, image: svg('#b9e6ff', '🐱') },
];

function fakeModule(): EmojiModule {
  interface Store {
    rows: FakeRow[];
    /** 계정별로 산 이모지 id */
    owned: Record<string, string[]>;
  }
  const read = (): Store => {
    try {
      const raw = localStorage.getItem(FAKE_KEY);
      if (raw) return JSON.parse(raw) as Store;
    } catch {
      /* 무시 */
    }
    return { rows: SEED.map((r) => ({ ...r })), owned: {} };
  };
  const write = (s: Store) => {
    try {
      localStorage.setItem(FAKE_KEY, JSON.stringify(s));
    } catch {
      /* 무시 */
    }
  };
  const me = () => {
    const a = getAccount();
    if (!a) err('unauthorized');
    return a!;
  };
  const view = (s: Store): EmojiInfo[] => {
    const a = me();
    const uk = a.username.toLowerCase();
    return s.rows
      .map((r) => {
        const mine = r.ownerKey === uk;
        const owned = mine || !!s.owned[uk]?.includes(r.id) || !!a.profile.admin;
        return { id: r.id, name: r.name, price: r.price, ownerName: r.ownerName, mine, owned };
      })
      .sort((x, y) => Number(y.owned) - Number(x.owned) || x.name.localeCompare(y.name));
  };
  return {
    async list() {
      me();
      await fakeNet();
      return view(read());
    },
    async upload(name, price, image) {
      const a = me();
      await fakeNet();
      const s = read();
      const uk = a.username.toLowerCase();
      if (!name.trim() || !Number.isInteger(price) || price < 0 || price > EMOJI_PRICE_MAX) err('bad_request');
      if (s.rows.filter((r) => r.ownerKey === uk).length >= EMOJI_PER_USER_MAX) err('not_allowed');
      s.rows.push({ id: `e${Date.now().toString(36)}`, name: name.trim(), price, ownerName: a.profile.name, ownerKey: uk, mine: true, owned: true, image });
      write(s);
      return view(s);
    },
    async buy(id) {
      const a = me();
      await fakeNet();
      const s = read();
      const uk = a.username.toLowerCase();
      const r = s.rows.find((x) => x.id === id);
      if (!r) return err('not_found');
      if (r.ownerKey === uk || s.owned[uk]?.includes(id)) err('already_owned');
      if (r.price > 0 && !a.profile.admin) {
        if (a.profile.crystals < r.price) err('not_enough_gems');
        patchFakeProfile((p) => {
          p.crystals -= r.price;
        });
      }
      (s.owned[uk] ??= []).push(id);
      write(s);
      return view(s);
    },
    async setPrice(id, price) {
      const a = me();
      await fakeNet();
      const s = read();
      const r = s.rows.find((x) => x.id === id);
      if (!r) return err('not_found');
      if (r.ownerKey !== a.username.toLowerCase()) err('not_allowed');
      r.price = price;
      write(s);
      return view(s);
    },
    async remove(id) {
      const a = me();
      await fakeNet();
      const s = read();
      const r = s.rows.find((x) => x.id === id);
      if (!r) return err('not_found');
      if (r.ownerKey !== a.username.toLowerCase() && !a.profile.admin) err('not_allowed');
      s.rows = s.rows.filter((x) => x.id !== id);
      write(s);
      return view(s);
    },
    async image(id) {
      return read().rows.find((x) => x.id === id)?.image ?? err('not_found');
    },
  };
}

const api: EmojiModule = isFakeAccounts()
  ? fakeModule()
  : {
      list: () => real.listEmojis(),
      upload: async (n, p, i) => (await real.uploadEmoji(n, p, i)).emojis,
      buy: async (id) => (await real.buyEmoji(id)).emojis,
      setPrice: (id, p) => real.setEmojiPrice(id, p),
      remove: (id) => real.deleteEmoji(id),
      image: (id) => real.fetchEmojiImage(id),
    };

export const listEmojis = () => api.list();
export const uploadEmoji = (name: string, price: number, image: string) => api.upload(name, price, image);
export const buyEmoji = (id: string) => api.buy(id);
export const setEmojiPrice = (id: string, price: number) => api.setPrice(id, price);
export const deleteEmoji = (id: string) => api.remove(id);

const images = new Map<string, Promise<string>>();
/** 이모지 이미지(data URL). 한 번 받으면 기억한다. 실패하면 기억에서 지운다 */
export function emojiImage(id: string): Promise<string> {
  let p = images.get(id);
  if (!p) {
    p = api.image(id).catch((e: unknown) => {
      images.delete(id);
      throw e;
    });
    images.set(id, p);
  }
  return p;
}
