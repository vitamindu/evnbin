import { rankDelta } from '../src/data/ranks';
/**
 * 계정 저장소(아이디+비밀번호). Network 담당.
 *
 * - 저장: dataDir/accounts.json 하나(원자적 쓰기: 임시 파일 → rename). Fly에서는 볼륨 /data, 로컬은 ./.data.
 * - 비밀번호: scrypt(N=16384, r=8, p=1, 64바이트) + 사용자별 16바이트 salt, 비교는 timingSafeEqual.
 * - 토큰: 무작위 32바이트(base64url). 파일에는 SHA-256 해시만 저장, 30일 만료, 계정당 최대 10개.
 * - 아이디(로그인): 3~12자(영문·숫자·한글·밑줄), 대소문자 구분 없이 하나만. 비밀번호 6자 이상.
 * - 닉네임(profile.name, 화면·방 이름): 2~10자, 대소문자 구분 없이 하나만. 바꿀 수 있다.
 *   닉네임이 없던 예전 계정은 읽을 때 닉네임 = 아이디(10자로 자르고, 겹치면 뒤에 숫자)로 옮긴다.
 * - 친구: 계정마다 친구 계정 키 목록. 추가·삭제는 항상 양쪽에.
 * - 트로피·코인은 서버만 바꾼다(경기 결과). 클라이언트는 선택 캐릭터만.
 */
import { createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIGHTERS, type FighterId } from '../src/data/fighters';
import { SKINS, SKIN_SHOP_OPEN, getSkin, isSkinReleased } from '../src/data/skins';
import { MAX_POWER, upgradeCost } from '../src/data/power';
import { EVOLVE_COST, isEvolvable } from '../src/data/evolution';
import { masteryGain } from '../src/data/mastery';
import { boxTotals, rollFighterBox, type BoxItem } from '../src/data/boxes';
import { getShopItem, shopDay } from '../src/data/shop';
import { EMOJI_IMAGE_MAX_CHARS, EMOJI_NAME_MAX, EMOJI_PER_USER_MAX, EMOJI_PRICE_MAX, EMOJI_TOTAL_MAX, isBuiltinId } from '../src/data/emojis';
import type { EmojiInfo } from '../src/net/accountApi';
import { PASS_SKIN_REFUND, PASS_TIERS, PASS_XP, PREMIUM_PRICE, normalizePass, rewardOf, tierOf, type PassTrack } from '../src/data/pass';

/** 관리자 로그인 아이디(대소문자 무시). FG_ADMINS 환경 변수(쉼표 구분)로 바꿀 수 있다 */
export const ADMIN_USERNAMES = new Set(
  (process.env.FG_ADMINS ?? 'mineack991')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
import {
  ADMIN_GRANT_MAX,
  GUILD_CHAT_KEEP,
  RANKING_SIZE,
  type RankingEntry,
  type PublicProfile,
  HISTORY_KEEP,
  type HistoryTotals,
  type MatchRecord,
  GUILD_COST_COINS,
  GUILD_COST_GEMS,
  GUILD_CHAT_MAX,
  GUILD_DESC_MAX,
  GUILD_MAX_MEMBERS,
  GUILD_MAX_REQUESTS,
  type GuildJoinMode,
  type GuildRole,
  NICKNAME_MAX,
  isValidGuildName,
  isValidNickname,
  isValidPassword,
  isValidUsername,
  type AccountApiError,
  type AccountProfile as Profile,
} from '../src/net/accountApi';

export type AccountErrorCode = Exclude<AccountApiError, 'rate_limited'>;

export class AccountError extends Error {
  constructor(readonly code: AccountErrorCode) {
    super(code);
  }
}

export const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TOKENS = 10;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;
const TAG_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const TROPHY_WIN = 8;
export const TROPHY_LOSS = -4;
export const COINS_WIN = 20;
export const COINS_OTHER = 10;

interface StoredToken {
  /** SHA-256(토큰) hex */
  hash: string;
  expiresAt: number;
}

interface StoredUser {
  username: string;
  /** 닉네임(= profile.name). 예전 파일에는 없을 수 있다(읽을 때 채움) */
  nickname: string;
  /** 친구 계정 키 */
  friends: string[];
  salt: string;
  hash: string;
  createdAt: number;
  profile: Profile;
  tokens: StoredToken[];
  /** 들어가 있는 길드 id(= 소문자 길드 이름) */
  guild?: string;
  /** 전적(최근 HISTORY_KEEP판, 새 것이 앞) */
  history?: MatchRecord[];
  historyTotals?: HistoryTotals;
  /** 전적 초기화(30판 기준)를 한 번 했다는 표시(새 계정은 처음부터 달려 있다) */
  historyReset?: number;
  /** 쓸 수 있는 올린 이모지 id(올렸거나 샀다) */
  emojis?: string[];
}

interface StoredEmoji {
  name: string;
  /** 올린 사람 계정 키 */
  owner: string;
  price: number;
  /** 작은 이미지 data URL */
  image: string;
  createdAt: number;
}

interface StoredGuild {
  name: string;
  description: string;
  /** 마스터 계정 키 */
  leader: string;
  /** 부마스터 계정 키(임명된 순서) */
  vices: string[];
  /** 멤버 계정 키(들어온 순서, 마스터·부마스터 포함) */
  members: string[];
  createdAt: number;
  joinMode: GuildJoinMode;
  /** 가입 요청(승인 필요일 때) */
  requests: { key: string; at: number }[];
  /** 채팅(최근 GUILD_CHAT_KEEP개). from = 계정 키, null이면 알림 */
  chat: { id: number; from: string | null; text: string; at: number }[];
  nextChatId: number;
}

/** 가장 많이 쓴 캐릭터: 경기 수 → 트로피 → 선택한 캐릭터 */
function mainFighter(p: Profile): FighterId {
  let best: FighterId = p.selected;
  let score: [number, number] = [0, 0];
  for (const f of FIGHTERS) {
    const fp = p.fighters[f.id];
    const s: [number, number] = [fp?.games ?? 0, fp?.trophies ?? 0];
    if (s[0] > score[0] || (s[0] === score[0] && s[1] > score[1])) {
      best = f.id;
      score = s;
    }
  }
  return best;
}

/** 남기는 전적: 랭크 경기이고 상대·아군에 봇이 없다 */
const isKeptRecord = (r: MatchRecord): boolean => r.ranked === true && !r.players?.some((p) => p.bot);

/**
 * 전적 초기화(한 번만): 봇전·비랭크전 기록을 지우고, 합계(판수·승무패·KO 등)를 **남은 기록(최근 30판 이내의 랭크전)만으로 다시 센다**.
 * 기록이 최근 30판만 남아 있어 그보다 오래된 판은 봇전인지 구분할 수 없으므로 30판 기준으로 맞춘다(사용자 확정).
 * `historyReset` 표시가 있으면 다시 하지 않는다. 바뀌었으면 true.
 */
export const HISTORY_RESET_VERSION = 1;
export function purgeHistory(u: { history?: MatchRecord[]; historyTotals?: HistoryTotals; historyReset?: number }): boolean {
  if ((u.historyReset ?? 0) >= HISTORY_RESET_VERSION) return false;
  u.historyReset = HISTORY_RESET_VERSION;
  const kept = (u.history ?? []).filter(isKeptRecord);
  u.history = kept;
  const t = emptyTotals();
  for (const r of kept) {
    t.games++;
    if (r.outcome === 'win') t.wins++;
    else if (r.outcome === 'draw') t.draws++;
    else t.losses++;
    t.kills += r.kills;
    t.deaths += r.deaths;
    t.damage += r.damage;
    if (r.mvp) t.mvps++;
  }
  u.historyTotals = t;
  return true;
}

const emptyTotals = (): HistoryTotals => ({ games: 0, wins: 0, draws: 0, losses: 0, kills: 0, deaths: 0, damage: 0, mvps: 0 });

/** 예전 파일(직급·채팅 없음)을 지금 모양으로 */
function normalizeGuild(g: StoredGuild) {
  g.vices ??= [];
  g.requests ??= [];
  g.chat ??= [];
  g.nextChatId ??= 1;
  g.joinMode ??= 'open';
}

function pushChat(g: StoredGuild, from: string | null, text: string, at: number) {
  normalizeGuild(g);
  g.chat.push({ id: g.nextChatId++, from, text, at });
  if (g.chat.length > GUILD_CHAT_KEEP) g.chat.splice(0, g.chat.length - GUILD_CHAT_KEEP);
}

/** 한 줄 글: 제어 문자 빼고, 앞뒤 공백 정리, 최대 길이 */
function cleanText(t: string, max: number): string {
  return Array.from(t.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, ' ').trim()).slice(0, max).join('');
}

interface StoreFile {
  version: 1;
  /** 키 = 소문자 아이디 */
  users: Record<string, StoredUser>;
  /** 키 = 소문자 길드 이름 */
  guilds?: Record<string, StoredGuild>;
  /** 키 = 이모지 id. 서버 전체가 같이 쓴다 */
  emojis?: Record<string, StoredEmoji>;
}

export type MatchOutcome = 'win' | 'draw' | 'loss';

export interface AccountResult {
  /** 계정 키(소문자 아이디) */
  account: string;
  fighterId: FighterId;
  outcome: MatchOutcome;
  /** 팀 안 피해량 순위(0 = 1등)와 팀 인원(봇 포함) */
  place?: number;
  teamSize?: number;
  /** 숙련도 경험치 계산용(이 판에서 이 사람의 킬·피해량) */
  kills?: number;
  damage?: number;
}

export const validUsername = isValidUsername;
export const validPassword = isValidPassword;

export const accountKey = (username: string) => username.toLowerCase();
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFC'), salt, KEY_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export function defaultProfile(nickname: string): Profile {
  const fighters = {} as Profile['fighters'];
  for (const f of FIGHTERS) fighters[f.id] = { trophies: 0, power: 1 };
  const tag = Array.from({ length: 8 }, () => TAG_ALPHABET[randomInt(TAG_ALPHABET.length)]).join('');
  return { name: nickname, tag, level: 1, coins: 0, crystals: 0, selected: 'rivet', fighters, rankPoints: 0, evolved: [] };
}

/** 데이터 폴더: DATA_DIR → /data(있으면) → ./.data */
export function defaultDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (existsSync('/data')) return '/data';
  return join(process.cwd(), '.data');
}

export class AccountStore {
  private data: StoreFile = { version: 1, users: {} };
  /** 토큰 해시 → 계정 키 */
  private readonly byToken = new Map<string, string>();
  private readonly file: string;
  /** 같은 아이디·닉네임으로 동시에 가입하는 경우를 막는다 */
  private readonly signingUp = new Set<string>();
  private readonly reservedNicks = new Set<string>();
  /** 소문자 닉네임 → 계정 키 */
  private readonly byNick = new Map<string, string>();

  constructor(
    readonly dir: string,
    private readonly now: () => number = Date.now,
    private readonly log: (m: string) => void = (m) => console.log(m),
  ) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'accounts.json');
    this.load();
  }

  get size(): number {
    return Object.keys(this.data.users).length;
  }

  private load() {
    if (!existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as StoreFile;
      if (!parsed || typeof parsed.users !== 'object') throw new Error('bad format');
      this.data = { version: 1, users: parsed.users, guilds: parsed.guilds ?? {}, emojis: parsed.emojis ?? {} };
    } catch (err) {
      // 깨진 파일은 지우지 않고 옆에 남긴다
      const backup = `${this.file}.corrupt-${this.now()}`;
      renameSync(this.file, backup);
      this.log(`[accounts] could not read ${this.file} (${(err as Error).message}); moved to ${backup}`);
      this.data = { version: 1, users: {} };
    }
    const t = this.now();
    let migrated = 0;
    // 전적 정리: 봇전·비랭크전 기록은 지운다(합계에서도 뺀다)
    let purged = 0;
    for (const u of Object.values(this.data.users)) if (purgeHistory(u)) purged++;
    // 닉네임이 있는 계정을 먼저 등록하고, 없는 계정(예전 파일)은 아이디로 만든다
    const entries = Object.entries(this.data.users);
    for (const [key, u] of entries) {
      if (u.nickname && isValidNickname(u.nickname) && !this.byNick.has(u.nickname.toLowerCase())) this.byNick.set(u.nickname.toLowerCase(), key);
      else u.nickname = '';
    }
    for (const [key, u] of entries) {
      u.tokens = (u.tokens ?? []).filter((tok) => tok.expiresAt > t);
      for (const tok of u.tokens) this.byToken.set(tok.hash, key);
      u.friends = Array.isArray(u.friends) ? u.friends.filter((f) => typeof f === 'string') : [];
      if (!u.nickname) {
        u.nickname = this.freeNickname(u.username);
        this.byNick.set(u.nickname.toLowerCase(), key);
        migrated++;
      }
      u.profile = normalizeProfile(u.profile, u.nickname);
    }
    // 없어진 계정을 가리키는 친구 정리
    for (const u of Object.values(this.data.users)) u.friends = u.friends.filter((f) => this.data.users[f]);
    if (purged) this.log(`[accounts] removed bot/unranked match history from ${purged} account(s)`);
    if (migrated) this.log(`[accounts] gave nicknames to ${migrated} older account(s)`);
    if (migrated || purged) this.save();
  }

  /** 아이디에서 쓸 수 있는 닉네임: 10자로 자르고, 겹치면 뒤에 숫자 */
  private freeNickname(username: string): string {
    let base = Array.from(username.replace(/[^A-Za-z0-9_가-힣]/gu, '')).join('');
    if (Array.from(base).length < 2) base = (base + '__').slice(0, 2);
    const fit = (b: string, suffix: string) => Array.from(b).slice(0, NICKNAME_MAX - suffix.length).join('') + suffix;
    const first = fit(base, '');
    if (!this.nickTaken(first)) return first;
    for (let i = 2; ; i++) {
      const n = fit(base, String(i));
      if (!this.nickTaken(n)) return n;
    }
  }

  private nickTaken(nickname: string, exceptKey?: string): boolean {
    const k = nickname.toLowerCase();
    const owner = this.byNick.get(k);
    return (owner !== undefined && owner !== exceptKey) || this.reservedNicks.has(k);
  }

  /** 원자적 저장: 임시 파일에 쓰고 rename */
  private save() {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data));
    renameSync(tmp, this.file);
  }

  async signup(username: unknown, password: unknown, nickname: unknown): Promise<{ token: string; profile: Profile; username: string }> {
    if (!validUsername(username)) throw new AccountError('invalid_username');
    if (!isValidNickname(nickname)) throw new AccountError('invalid_nickname');
    if (!validPassword(password)) throw new AccountError('weak_password');
    const key = accountKey(username);
    const nick = nickname.toLowerCase();
    if (this.data.users[key] || this.signingUp.has(key)) throw new AccountError('username_taken');
    if (this.nickTaken(nickname)) throw new AccountError('nickname_taken');
    this.signingUp.add(key);
    this.reservedNicks.add(nick);
    try {
      const salt = randomBytes(16);
      const hash = await scrypt(password, salt);
      if (this.data.users[key]) throw new AccountError('username_taken');
      const user: StoredUser = {
        username,
        nickname,
        friends: [],
        salt: salt.toString('base64'),
        hash: hash.toString('base64'),
        createdAt: this.now(),
        historyReset: HISTORY_RESET_VERSION, // 새 계정은 초기화할 옛 전적이 없다
        profile: defaultProfile(nickname),
        tokens: [],
      };
      this.data.users[key] = user;
      this.byNick.set(nick, key);
      const token = this.issueToken(key, user);
      this.save();
      return { token, profile: present(user, this.data.guilds), username };
    } finally {
      this.signingUp.delete(key);
      this.reservedNicks.delete(nick);
    }
  }

  async login(username: unknown, password: unknown): Promise<{ token: string; profile: Profile; username: string }> {
    const key = typeof username === 'string' ? accountKey(username) : '';
    const user = key ? this.data.users[key] : undefined;
    const pw = typeof password === 'string' ? password : '';
    // 없는 아이디도 같은 시간이 걸리게 한 번 계산한다
    const salt = user ? Buffer.from(user.salt, 'base64') : randomBytes(16);
    const got = await scrypt(pw, salt);
    if (!user) throw new AccountError('bad_credentials');
    const want = Buffer.from(user.hash, 'base64');
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw new AccountError('bad_credentials');
    const token = this.issueToken(key, user);
    this.save();
    return { token, profile: present(user, this.data.guilds), username: user.username };
  }

  /** 토큰 → 계정 키(없거나 만료면 null) */
  verify(token: unknown): string | null {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const h = sha256(token);
    const key = this.byToken.get(h);
    if (!key) return null;
    const user = this.data.users[key];
    const tok = user?.tokens.find((t) => t.hash === h);
    if (!user || !tok) {
      this.byToken.delete(h);
      return null;
    }
    if (tok.expiresAt <= this.now()) {
      user.tokens = user.tokens.filter((t) => t !== tok);
      this.byToken.delete(h);
      this.save();
      return null;
    }
    return key;
  }

  logout(token: unknown): boolean {
    const key = this.verify(token);
    if (!key) return false;
    const h = sha256(token as string);
    const user = this.data.users[key]!;
    user.tokens = user.tokens.filter((t) => t.hash !== h);
    this.byToken.delete(h);
    this.save();
    return true;
  }

  profile(key: string): Profile | null {
    const u = this.data.users[key];
    return u ? present(u, this.data.guilds) : null;
  }

  /** 로그인 아이디(가입할 때 쓴 대소문자 그대로) */
  username(key: string): string | null {
    return this.data.users[key]?.username ?? null;
  }

  /** 닉네임(화면·방에서 쓰는 이름) */
  nickname(key: string): string | null {
    return this.data.users[key]?.nickname ?? null;
  }

  /** 닉네임 → 계정 키(대소문자 무시) */
  findByNickname(nickname: unknown): string | null {
    if (typeof nickname !== 'string') return null;
    return this.byNick.get(nickname.trim().toLowerCase()) ?? null;
  }

  /** 닉네임 바꾸기. 같은 닉네임의 대소문자만 바꾸는 것은 된다 */
  changeNickname(key: string, nickname: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (!isValidNickname(nickname)) throw new AccountError('invalid_nickname');
    if (this.nickTaken(nickname, key)) throw new AccountError('nickname_taken');
    this.byNick.delete(u.nickname.toLowerCase());
    this.byNick.set(nickname.toLowerCase(), key);
    u.nickname = nickname;
    u.profile.name = nickname;
    this.save();
    return present(u, this.data.guilds);
  }

  /** 친구 계정 키 목록 */
  friends(key: string): string[] {
    return [...(this.data.users[key]?.friends ?? [])];
  }

  /** 닉네임으로 친구 추가(바로 서로 친구) */
  addFriend(key: string, nickname: unknown) {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const other = this.findByNickname(nickname);
    if (!other) throw new AccountError('not_found');
    if (other === key) throw new AccountError('self');
    if (u.friends.includes(other)) throw new AccountError('already_friends');
    const o = this.data.users[other]!;
    u.friends.push(other);
    if (!o.friends.includes(key)) o.friends.push(key);
    this.save();
  }

  /** 닉네임으로 친구 삭제(서로). 그런 계정이 없거나 친구가 아니면 not_found */
  removeFriend(key: string, nickname: unknown) {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const other = this.findByNickname(nickname);
    if (!other || !u.friends.includes(other)) throw new AccountError('not_found');
    const o = this.data.users[other]!;
    u.friends = u.friends.filter((f) => f !== other);
    o.friends = o.friends.filter((f) => f !== key);
    this.save();
  }

  /** 클라이언트가 바꿀 수 있는 것은 선택 캐릭터뿐 */
  updateSelected(key: string, selected: unknown): Profile | null {
    const u = this.data.users[key];
    if (!u) return null;
    if (typeof selected !== 'string' || !FIGHTERS.some((f) => f.id === selected)) return null;
    u.profile.selected = selected as FighterId;
    this.save();
    return present(u, this.data.guilds);
  }

  /** 프로필 사진: 작은 이미지 data URL(jpeg/webp/png, 6만 자 이하). null이면 지운다 */
  setAvatar(key: string, avatar: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (avatar === null) delete u.profile.avatar;
    else {
      if (typeof avatar !== 'string' || avatar.length > 60_000 || !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(avatar)) {
        throw new AccountError('bad_request');
      }
      u.profile.avatar = avatar;
    }
    this.save();
    return present(u, this.data.guilds);
  }

  // ───────────── 이모지 마켓 ─────────────

  private emojiList(): Record<string, StoredEmoji> {
    return (this.data.emojis ??= {});
  }

  /** 서버 전체 이모지 목록(내 기준 소유 표시) */
  listEmojis(key: string): EmojiInfo[] {
    const me = this.data.users[key];
    const out: EmojiInfo[] = [];
    for (const [id, e] of Object.entries(this.emojiList())) {
      const mine = e.owner === key;
      out.push({
        id,
        name: e.name,
        price: e.price,
        ownerName: this.data.users[e.owner]?.nickname ?? '?',
        mine,
        owned: mine || !!me?.emojis?.includes(id) || (me ? isAdmin(me) : false),
      });
    }
    return out.sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
  }

  /** 이모지 이미지(data URL). 없으면 null */
  emojiImage(id: unknown): string | null {
    return typeof id === 'string' ? (this.emojiList()[id]?.image ?? null) : null;
  }

  /** 이 계정이 그 이모지를 쓸 수 있는가(기본 이모지는 누구나) */
  canUseEmoji(key: string | null, id: string): boolean {
    if (isBuiltinId(id)) return true;
    const e = this.emojiList()[id];
    const u = key ? this.data.users[key] : undefined;
    if (!e || !u) return false;
    return e.owner === key || isAdmin(u) || !!u.emojis?.includes(id);
  }

  uploadEmoji(key: string, name: unknown, price: unknown, image: unknown): string {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const list = this.emojiList();
    const clean = typeof name === 'string' ? cleanText(name, EMOJI_NAME_MAX) : '';
    if (!clean) throw new AccountError('bad_request');
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > EMOJI_PRICE_MAX) throw new AccountError('bad_request');
    if (typeof image !== 'string' || image.length > EMOJI_IMAGE_MAX_CHARS || !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(image)) {
      throw new AccountError('bad_request');
    }
    const all = Object.values(list);
    if (all.length >= EMOJI_TOTAL_MAX || all.filter((e) => e.owner === key).length >= EMOJI_PER_USER_MAX) throw new AccountError('not_allowed');
    const id = `e${randomBytes(6).toString('hex')}`;
    list[id] = { name: clean, owner: key, price, image, createdAt: this.now() };
    this.save();
    return id;
  }

  /** 구매: 산 사람의 다이아가 올린 사람에게 간다(관리자는 다이아가 안 줄지만 올린 사람은 받는다) */
  buyEmoji(key: string, id: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const e = typeof id === 'string' ? this.emojiList()[id] : undefined;
    if (!e || typeof id !== 'string') throw new AccountError('not_found');
    if (e.owner === key || u.emojis?.includes(id)) throw new AccountError('already_owned');
    if (e.price > 0 && !isAdmin(u)) {
      if (u.profile.crystals < e.price) throw new AccountError('not_enough_gems');
      u.profile.crystals -= e.price;
    }
    const seller = this.data.users[e.owner];
    if (seller && e.price > 0) seller.profile.crystals += e.price;
    (u.emojis ??= []).push(id);
    this.save();
    return present(u, this.data.guilds);
  }

  setEmojiPrice(key: string, id: unknown, price: unknown): void {
    const e = typeof id === 'string' ? this.emojiList()[id] : undefined;
    if (!e) throw new AccountError('not_found');
    if (e.owner !== key) throw new AccountError('not_allowed');
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > EMOJI_PRICE_MAX) throw new AccountError('bad_request');
    e.price = price;
    this.save();
  }

  deleteEmoji(key: string, id: unknown): void {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const list = this.emojiList();
    const e = typeof id === 'string' ? list[id] : undefined;
    if (!e || typeof id !== 'string') throw new AccountError('not_found');
    if (e.owner !== key && !isAdmin(u)) throw new AccountError('not_allowed');
    delete list[id];
    for (const x of Object.values(this.data.users)) if (x.emojis) x.emojis = x.emojis.filter((v) => v !== id);
    this.save();
  }

  /** 캐릭터에 스킨 입히기(skinId=null이면 기본). 가진 스킨만 */
  equipSkin(key: string, fighterId: unknown, skinId: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (typeof fighterId !== 'string' || !FIGHTERS.some((f) => f.id === fighterId)) throw new AccountError('bad_request');
    const sel = { ...(u.profile.skinSel ?? {}) };
    if (skinId === null) delete sel[fighterId as FighterId];
    else {
      const skin = typeof skinId === 'string' ? getSkin(skinId) : undefined;
      if (!skin || skin.fighterId !== fighterId) throw new AccountError('bad_request');
      if (!owns(u, skin.id)) throw new AccountError('not_owned');
      sel[fighterId as FighterId] = skin.id;
    }
    u.profile.skinSel = sel;
    this.save();
    return present(u, this.data.guilds);
  }

  /** 다이아로 스킨 사기(상점이 열려 있을 때만) */
  buySkin(key: string, skinId: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const skin = typeof skinId === 'string' ? getSkin(skinId) : undefined;
    if (!skin) throw new AccountError('bad_request');
    if (owns(u, skin.id)) throw new AccountError('already_owned');
    if (!isSkinReleased(skin)) throw new AccountError('shop_closed'); // 미출시: 관리자 전용
    if (!SKIN_SHOP_OPEN) throw new AccountError('shop_closed');
    if (!isAdmin(u)) {
      if (u.profile.crystals < skin.price) throw new AccountError('not_enough_gems');
      u.profile.crystals -= skin.price;
    }
    u.profile.skins = [...(u.profile.skins ?? []), skin.id];
    this.save();
    return present(u, this.data.guilds);
  }

  /** 이 계정이 그 파이터를 진화시켰는가(경기 시작 때 서버가 읽는다. 게스트·모르는 계정은 false) */
  isEvolved(key: string, fighterId: FighterId): boolean {
    return !!this.data.users[key]?.profile.evolved?.includes(fighterId);
  }

  /** 파이터 진화: 공용 코인 EVOLVE_COST개를 쓴다(계정당 파이터마다 1회, 영구). 관리자는 코인 없이 가능 */
  evolveFighter(key: string, fighterId: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (!isEvolvable(fighterId)) throw new AccountError('bad_request');
    const evolved = u.profile.evolved ?? [];
    if (evolved.includes(fighterId)) throw new AccountError('already_owned');
    if (!isAdmin(u)) {
      if (u.profile.coins < EVOLVE_COST) throw new AccountError('not_enough_coins');
      u.profile.coins -= EVOLVE_COST;
    }
    u.profile.evolved = [...evolved, fighterId];
    this.save();
    return present(u, this.data.guilds);
  }

  /** 캐릭터 레벨 업(최대 MAX_POWER). 코인이 든다. 관리자는 무료(무한 코인) */
  upgradeFighter(key: string, fighterId: unknown): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (typeof fighterId !== 'string' || !FIGHTERS.some((f) => f.id === fighterId)) throw new AccountError('bad_request');
    const fp = (u.profile.fighters[fighterId as FighterId] ??= { trophies: 0, power: 1 });
    const cost = upgradeCost(fp.power);
    if (cost === null || fp.power >= MAX_POWER) throw new AccountError('max_level');
    if (!isAdmin(u)) {
      if (u.profile.coins < cost) throw new AccountError('not_enough_coins');
      u.profile.coins -= cost;
    }
    fp.power += 1;
    this.save();
    return present(u, this.data.guilds);
  }

  /** 파이터 상자 하나 열기(관리자도 상자는 있어야 연다). rand는 테스트용 */
  openBox(key: string, rand: () => number = () => randomInt(0, 2 ** 32) / 2 ** 32): { profile: Profile; items: BoxItem[] } {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if ((u.profile.boxes ?? 0) < 1) throw new AccountError('no_boxes');
    u.profile.boxes = (u.profile.boxes ?? 0) - 1;
    const items = rollFighterBox(rand);
    const t = boxTotals(items);
    u.profile.coins += t.coins;
    u.profile.crystals += t.gems;
    this.save();
    return { profile: present(u, this.data.guilds), items };
  }

  // ───────────── 길드 ─────────────
  // 직급: 마스터(1명, leader) / 부마스터(vices) / 멤버. 가입 방식: open(바로) / approval(요청 → 마스터·부마스터 승인)
  private get guilds(): Record<string, StoredGuild> {
    return (this.data.guilds ??= {});
  }

  private guildRec(key: string): { id: string; g: StoredGuild } | null {
    const u = this.data.users[key];
    const id = u?.guild;
    if (!u || !id) return null;
    const g = this.guilds[id];
    if (!g || !g.members.includes(key)) {
      delete u.guild;
      return null;
    }
    normalizeGuild(g);
    return { id, g };
  }

  /** 들어가 있는 길드(사본). 없으면 null */
  guildOf(key: string): (StoredGuild & { id: string }) | null {
    const r = this.guildRec(key);
    if (!r) return null;
    const g = r.g;
    return { ...g, members: [...g.members], vices: [...g.vices], requests: g.requests.map((q) => ({ ...q })), chat: [...g.chat], id: r.id };
  }

  /** 길드 안 직급 */
  guildRole(key: string): GuildRole | null {
    const r = this.guildRec(key);
    if (!r) return null;
    return r.g.leader === key ? 'master' : r.g.vices.includes(key) ? 'vice' : 'member';
  }

  private staff(key: string): { id: string; g: StoredGuild; role: GuildRole } {
    if (!this.data.users[key]) throw new AccountError('unauthorized');
    const r = this.guildRec(key);
    if (!r) throw new AccountError('not_in_guild');
    const role = r.g.leader === key ? 'master' : r.g.vices.includes(key) ? 'vice' : 'member';
    return { ...r, role };
  }

  private system(g: StoredGuild, text: string) {
    pushChat(g, null, text, this.now());
  }

  /** 길드 만들기(만든 사람 = 마스터). 코인 GUILD_COST_COINS + 다이아 GUILD_COST_GEMS(관리자는 무료). 처음 가입 방식은 승인 필요 */
  createGuild(key: string, name: unknown, description: unknown = ''): void {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (this.guildRec(key)) throw new AccountError('already_in_guild');
    if (!isValidGuildName(name)) throw new AccountError('invalid_guild_name');
    const id = name.trim().toLowerCase();
    if (this.guilds[id]) throw new AccountError('guild_taken');
    if (!isAdmin(u)) {
      if (u.profile.coins < GUILD_COST_COINS) throw new AccountError('not_enough_coins');
      if (u.profile.crystals < GUILD_COST_GEMS) throw new AccountError('not_enough_gems');
      u.profile.coins -= GUILD_COST_COINS;
      u.profile.crystals -= GUILD_COST_GEMS;
    }
    const desc = typeof description === 'string' ? cleanText(description, GUILD_DESC_MAX) : '';
    const g: StoredGuild = { name: name.trim(), description: desc, leader: key, vices: [], members: [key], createdAt: this.now(), joinMode: 'approval', requests: [], chat: [], nextChatId: 1 };
    this.system(g, `${u.nickname}님이 길드를 만들었어요`);
    this.guilds[id] = g;
    this.removeRequestsOf(key);
    u.guild = id;
    this.save();
  }

  /** 가입: 자유 가입이면 바로 들어가고 'joined', 승인 필요면 요청을 남기고 'requested' */
  joinGuild(key: string, name: unknown): 'joined' | 'requested' {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (this.guildRec(key)) throw new AccountError('already_in_guild');
    const id = typeof name === 'string' ? name.trim().toLowerCase() : '';
    const g = this.guilds[id];
    if (!g) throw new AccountError('not_found');
    normalizeGuild(g);
    if (g.members.length >= GUILD_MAX_MEMBERS) throw new AccountError('guild_full');
    if (g.joinMode === 'approval') {
      if (g.requests.some((q) => q.key === key)) throw new AccountError('already_requested');
      g.requests.push({ key, at: this.now() });
      if (g.requests.length > GUILD_MAX_REQUESTS) g.requests.shift();
      this.save();
      return 'requested';
    }
    this.addMember(id, g, key);
    this.save();
    return 'joined';
  }

  private addMember(id: string, g: StoredGuild, key: string) {
    const u = this.data.users[key]!;
    g.members.push(key);
    g.requests = g.requests.filter((q) => q.key !== key);
    u.guild = id;
    this.removeRequestsOf(key);
    this.system(g, `${u.nickname}님이 들어왔어요`);
  }

  /** 다른 길드들에 남긴 가입 요청 지우기(길드에 들어가면) */
  private removeRequestsOf(key: string) {
    for (const g of Object.values(this.guilds)) if (g.requests?.length) g.requests = g.requests.filter((q) => q.key !== key);
  }

  /** 가입 요청을 남긴 길드 이름들 */
  requestedGuilds(key: string): string[] {
    return Object.values(this.guilds)
      .filter((g) => g.requests?.some((q) => q.key === key))
      .map((g) => g.name);
  }

  /** 가입 요청 승인·거절(마스터·부마스터) */
  answerRequest(key: string, nickname: unknown, accept: boolean): void {
    const { id, g, role } = this.staff(key);
    if (role === 'member') throw new AccountError('not_allowed');
    const other = this.findByNickname(nickname);
    if (!other || !g.requests.some((q) => q.key === other)) throw new AccountError('not_found');
    g.requests = g.requests.filter((q) => q.key !== other);
    if (accept) {
      if (this.guildRec(other)) {
        this.save();
        throw new AccountError('already_in_guild');
      }
      if (g.members.length >= GUILD_MAX_MEMBERS) {
        this.save();
        throw new AccountError('guild_full');
      }
      this.addMember(id, g, other);
    }
    this.save();
  }

  /** 추방: 마스터는 누구나, 부마스터는 마스터를 뺀 누구나. 자기 자신은 안 된다(나가기를 쓴다) */
  kickMember(key: string, nickname: unknown): void {
    const { g, role } = this.staff(key);
    if (role === 'member') throw new AccountError('not_allowed');
    const other = this.findByNickname(nickname);
    if (!other || !g.members.includes(other)) throw new AccountError('not_found');
    if (other === key) throw new AccountError('self');
    if (other === g.leader) throw new AccountError('not_allowed');
    g.members = g.members.filter((m) => m !== other);
    g.vices = g.vices.filter((m) => m !== other);
    delete this.data.users[other]!.guild;
    this.system(g, `${this.nickname(other)}님이 추방됐어요`);
    this.save();
  }

  /** 부마스터 임명(on=true)·해제(on=false). 마스터만 */
  setVice(key: string, nickname: unknown, on: boolean): void {
    const { g, role } = this.staff(key);
    if (role !== 'master') throw new AccountError('not_allowed');
    const other = this.findByNickname(nickname);
    if (!other || !g.members.includes(other) || other === key) throw new AccountError('not_found');
    const was = g.vices.includes(other);
    if (on && !was) g.vices.push(other);
    if (!on && was) g.vices = g.vices.filter((m) => m !== other);
    if (on !== was) this.system(g, on ? `${this.nickname(other)}님이 부마스터가 됐어요` : `${this.nickname(other)}님이 부마스터에서 내려왔어요`);
    this.save();
  }

  /** 길드 설정(마스터만): 가입 방식, 소개 */
  guildSettings(key: string, opts: { joinMode?: unknown; description?: unknown }): void {
    const { g, role } = this.staff(key);
    if (role !== 'master') throw new AccountError('not_allowed');
    if (opts.joinMode !== undefined) {
      if (opts.joinMode !== 'open' && opts.joinMode !== 'approval') throw new AccountError('bad_request');
      g.joinMode = opts.joinMode;
    }
    if (opts.description !== undefined) {
      if (typeof opts.description !== 'string') throw new AccountError('bad_request');
      g.description = cleanText(opts.description, GUILD_DESC_MAX);
    }
    this.save();
  }

  /** 길드 나가기. 마스터가 나가면 가장 먼저 임명된 부마스터 → 없으면 가장 먼저 들어온 멤버가 마스터. 마지막 사람이 나가면 길드가 없어진다 */
  leaveGuild(key: string): void {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const r = this.guildRec(key);
    if (!r) throw new AccountError('not_in_guild');
    const { g, id } = r;
    g.members = g.members.filter((m) => m !== key);
    g.vices = g.vices.filter((m) => m !== key);
    delete u.guild;
    if (!g.members.length) delete this.guilds[id];
    else {
      this.system(g, `${u.nickname}님이 나갔어요`);
      if (g.leader === key) {
        g.leader = g.vices[0] ?? g.members[0]!;
        g.vices = g.vices.filter((m) => m !== g.leader);
        this.system(g, `${this.nickname(g.leader)}님이 새 마스터가 됐어요`);
      }
    }
    this.save();
  }

  /** 길드 채팅 보내기(1초에 1번, 100자까지) */
  guildChat(key: string, text: unknown): void {
    const { g } = this.staff(key);
    if (typeof text !== 'string') throw new AccountError('bad_request');
    const t = cleanText(text, GUILD_CHAT_MAX);
    if (!t) throw new AccountError('bad_request');
    const now = this.now();
    if (now - (this.lastChat.get(key) ?? 0) < 1000) throw new AccountError('rate_limited_chat');
    this.lastChat.set(key, now);
    pushChat(g, key, t, now);
    this.save();
  }
  private readonly lastChat = new Map<string, number>();

  /** 길드 찾기: 이름에 q가 들어간 길드(없으면 전부), 멤버 많은 순 최대 20개 */
  searchGuilds(q: unknown): { name: string; description: string; members: number; leader: string; joinMode: GuildJoinMode }[] {
    const needle = typeof q === 'string' ? q.trim().toLowerCase() : '';
    return Object.entries(this.guilds)
      .filter(([id]) => !needle || id.includes(needle))
      .map(([, g]) => {
        normalizeGuild(g);
        return { name: g.name, description: g.description, members: g.members.length, leader: this.nickname(g.leader) ?? '', joinMode: g.joinMode };
      })
      .sort((a, b) => b.members - a.members || a.name.localeCompare(b.name))
      .slice(0, 20);
  }

  /** 상점에서 사기. 다이아(관리자는 무료)를 내고 받은 것을 돌려준다. 오늘의 선물은 하루 1번 */
  buyShopItem(key: string, itemId: unknown): { profile: Profile; got: { coins: number; gems: number; boxes: number; skin?: string } } {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const item = typeof itemId === 'string' ? getShopItem(itemId) : undefined;
    if (!item) throw new AccountError('bad_request');
    const p = u.profile;
    const got = { coins: 0, gems: 0, boxes: 0 } as { coins: number; gems: number; boxes: number; skin?: string };
    if (item.kind === 'daily') {
      const today = shopDay(this.now());
      if (p.dailyClaimed === today) throw new AccountError('already_claimed');
      p.dailyClaimed = today;
      got.coins = item.coins;
      got.gems = item.gems;
      got.boxes = item.boxes;
    } else {
      if (item.kind === 'skin') {
        const skin = getSkin(item.skinId);
        if (!skin || !isSkinReleased(skin)) throw new AccountError(skin ? 'shop_closed' : 'bad_request');
        if (owns(u, skin.id)) throw new AccountError('already_owned');
        got.skin = skin.id;
      }
      if (!isAdmin(u)) {
        if (p.crystals < item.price) throw new AccountError('not_enough_gems');
        p.crystals -= item.price;
      }
      if (item.kind === 'box') got.boxes = item.boxes;
      if (item.kind === 'coins') got.coins = item.coins;
    }
    p.coins += got.coins;
    p.crystals += got.gems;
    p.boxes = (p.boxes ?? 0) + got.boxes;
    if (got.skin) p.skins = [...(p.skins ?? []), got.skin];
    this.save();
    return { profile: present(u, this.data.guilds), got };
  }

  /** 시즌 패스 보상 받기: 열린 단계만, 프리미엄 줄은 프리미엄이 있어야 */
  claimPass(key: string, tier: unknown, track: unknown): { profile: Profile; got: { coins: number; gems: number; boxes: number; skin?: string } } {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    if (typeof tier !== 'number' || !Number.isInteger(tier) || tier < 1 || tier > PASS_TIERS) throw new AccountError('bad_request');
    if (track !== 'free' && track !== 'premium') throw new AccountError('bad_request');
    const pass = normalizePass(u.profile.pass);
    if (tier > tierOf(pass.xp)) throw new AccountError('tier_locked');
    if (track === 'premium' && !pass.premium) throw new AccountError('premium_required');
    const claimed = track === 'free' ? pass.claimedFree : pass.claimedPremium;
    if (claimed.includes(tier)) throw new AccountError('already_claimed');
    claimed.push(tier);
    const rw = { ...rewardOf(track as PassTrack, tier) };
    const got = { coins: rw.coins ?? 0, gems: rw.gems ?? 0, boxes: rw.boxes ?? 0 } as { coins: number; gems: number; boxes: number; skin?: string };
    if (rw.skin && !isReleasedId(rw.skin)) delete rw.skin; // 미출시 스킨은 보상으로 주지 않는다
    if (rw.skin) {
      if (owns(u, rw.skin)) got.gems += PASS_SKIN_REFUND;
      else got.skin = rw.skin;
    }
    const p = u.profile;
    p.pass = pass;
    p.coins += got.coins;
    p.crystals += got.gems;
    p.boxes = (p.boxes ?? 0) + got.boxes;
    if (got.skin) p.skins = [...(p.skins ?? []), got.skin];
    this.save();
    return { profile: present(u, this.data.guilds), got };
  }

  /** 프리미엄 패스 사기(다이아, 관리자는 무료) */
  buyPremiumPass(key: string): Profile {
    const u = this.data.users[key];
    if (!u) throw new AccountError('unauthorized');
    const pass = normalizePass(u.profile.pass);
    if (pass.premium) throw new AccountError('already_premium');
    if (!isAdmin(u)) {
      if (u.profile.crystals < PREMIUM_PRICE) throw new AccountError('not_enough_gems');
      u.profile.crystals -= PREMIUM_PRICE;
    }
    pass.premium = true;
    u.profile.pass = pass;
    this.save();
    return present(u, this.data.guilds);
  }

  /** 관리자 지급: target = 닉네임 한 명 또는 '*'(서버의 모든 계정). 코인·보석(다이아) 0~ADMIN_GRANT_MAX */
  adminGrant(adminKey: string, target: unknown, coins: unknown, gems: unknown): { count: number; coins: number; gems: number } {
    const a = this.data.users[adminKey];
    if (!a) throw new AccountError('unauthorized');
    if (!isAdmin(a)) throw new AccountError('not_allowed');
    const amount = (v: unknown) => {
      const n = v === undefined || v === null || v === '' ? 0 : Number(v);
      if (!Number.isInteger(n) || n < 0 || n > ADMIN_GRANT_MAX) throw new AccountError('bad_request');
      return n;
    };
    const c = amount(coins);
    const g = amount(gems);
    if (!c && !g) throw new AccountError('bad_request');
    let keys: string[];
    if (target === '*') keys = Object.keys(this.data.users);
    else {
      const k = this.findByNickname(target);
      if (!k) throw new AccountError('not_found');
      keys = [k];
    }
    for (const k of keys) {
      const p = this.data.users[k]!.profile;
      p.coins += c;
      p.crystals += g;
    }
    this.save();
    this.log(`[admin] ${a.username} granted coins ${c} gems ${g} to ${target === '*' ? `everyone (${keys.length})` : String(target)}`);
    return { count: keys.length, coins: c, gems: g };
  }

  /** 다른 사람 프로필(닉네임). 없으면 not_found */
  publicProfile(nickname: unknown): PublicProfile {
    const k = this.findByNickname(nickname);
    const u = k ? this.data.users[k] : undefined;
    if (!k || !u) throw new AccountError('not_found');
    const g = u.guild ? this.data.guilds?.[u.guild] : undefined;
    const fighterId = mainFighter(u.profile);
    const skin = this.skinFor(k, fighterId);
    const fighters: PublicProfile['fighters'] = {};
    for (const f of FIGHTERS) {
      const fp = u.profile.fighters[f.id];
      if (fp) fighters[f.id] = { trophies: fp.trophies, ...(fp.games ? { games: fp.games } : {}), ...(fp.mastery ? { mastery: fp.mastery } : {}) };
    }
    return {
      nickname: u.nickname,
      tag: u.profile.tag,
      rankPoints: u.profile.rankPoints ?? 0,
      ...(u.profile.avatar ? { avatar: u.profile.avatar } : {}),
      ...(g && g.members.includes(k) ? { guild: g.name } : {}),
      fighterId,
      ...(skin ? { skin } : {}),
      fighters,
      totals: { ...(u.historyTotals ?? emptyTotals()) },
    };
  }

  /** 서버 전체 랭킹(랭크 점수 높은 순, 같으면 같은 순위·먼저 가입한 사람이 위) */
  ranking(key: string | null): { top: RankingEntry[]; me: RankingEntry | null; total: number } {
    const all = Object.entries(this.data.users)
      .map(([k, u]) => ({ k, u }))
      .sort((a, b) => (b.u.profile.rankPoints ?? 0) - (a.u.profile.rankPoints ?? 0) || a.u.createdAt - b.u.createdAt);
    const entries: RankingEntry[] = [];
    let mine: RankingEntry | null = null;
    let rank = 0;
    let prev = -1;
    all.forEach(({ k, u }, i) => {
      const rp = u.profile.rankPoints ?? 0;
      if (rp !== prev) {
        rank = i + 1;
        prev = rp;
      }
      if (i >= RANKING_SIZE && k !== key) return;
      const g = u.guild ? this.data.guilds?.[u.guild] : undefined;
      const fighterId = mainFighter(u.profile);
      const skin = this.skinFor(k, fighterId);
      const e: RankingEntry = {
        rank,
        nickname: u.nickname,
        rankPoints: rp,
        ...(u.profile.avatar ? { avatar: u.profile.avatar } : {}),
        ...(g && g.members.includes(k) ? { guild: g.name } : {}),
        fighterId,
        ...(skin ? { skin } : {}),
      };
      if (i < RANKING_SIZE) entries.push(e);
      if (k === key) mine = e;
    });
    return { top: entries, me: mine, total: all.length };
  }

  /** 전적 한 판 남기기. 랭크 경기(봇 없는 양 팀 동수 3명 이상)만 남긴다 — 봇전·비랭크전은 기록하지 않는다 */
  recordMatch(key: string, rec: MatchRecord): void {
    const u = this.data.users[key];
    if (!u || !isKeptRecord(rec)) return;
    u.history = [rec, ...(u.history ?? [])].slice(0, HISTORY_KEEP);
    const t = (u.historyTotals ??= emptyTotals());
    t.games++;
    if (rec.outcome === 'win') t.wins++;
    else if (rec.outcome === 'draw') t.draws++;
    else t.losses++;
    t.kills += rec.kills;
    t.deaths += rec.deaths;
    t.damage += rec.damage;
    if (rec.mvp) t.mvps++;
    this.save();
  }

  /** 전적(사본) */
  history(key: string): { records: MatchRecord[]; totals: HistoryTotals } {
    const u = this.data.users[key];
    return { records: JSON.parse(JSON.stringify(u?.history ?? [])) as MatchRecord[], totals: { ...(u?.historyTotals ?? emptyTotals()) } };
  }

  /** 경기에 쓸 스킨(가진 것만) */
  skinFor(key: string, fighterId: FighterId): string | undefined {
    const u = this.data.users[key];
    const id = u?.profile.skinSel?.[fighterId];
    return u && id && owns(u, id) ? id : undefined;
  }

  /** 경기 결과: 캐릭터별 트로피(승 +8, 무 0, 패 −4, 0 아래로 안 내려감), 코인(승 +20, 그 외 +10) */
  /** ranked=false면 랭크 점수는 그대로(트로피·코인만) */
  applyMatchResults(results: readonly AccountResult[], ranked = false): Map<string, { rankPoints: number; rankDelta: number }> {
    const out = new Map<string, { rankPoints: number; rankDelta: number }>();
    let changed = false;
    for (const r of results) {
      const u = this.data.users[r.account];
      if (!u) continue;
      const fp = (u.profile.fighters[r.fighterId] ??= { trophies: 0, power: 1 });
      const delta = r.outcome === 'win' ? TROPHY_WIN : r.outcome === 'loss' ? TROPHY_LOSS : 0;
      fp.trophies = Math.max(0, fp.trophies + delta);
      fp.games = (fp.games ?? 0) + 1;
      fp.mastery = (fp.mastery ?? 0) + masteryGain({ outcome: r.outcome, kills: r.kills, damage: r.damage });
      u.profile.coins += r.outcome === 'win' ? COINS_WIN : COINS_OTHER;
      // 시즌 패스 경험치
      const pass = normalizePass(u.profile.pass);
      pass.xp += PASS_XP[r.outcome];
      u.profile.pass = pass;
      // 파이터 상자: 승리 +1
      if (r.outcome === 'win') u.profile.boxes = (u.profile.boxes ?? 0) + 1;
      const before = u.profile.rankPoints ?? 0;
      u.profile.rankPoints = Math.max(0, before + (ranked ? rankDelta(r.outcome, r.place ?? 0, r.teamSize ?? 1) : 0));
      out.set(r.account, { rankPoints: u.profile.rankPoints, rankDelta: u.profile.rankPoints - before });
      changed = true;
    }
    if (changed) this.save();
    return out;
  }

  private issueToken(key: string, user: StoredUser): string {
    const token = randomBytes(32).toString('base64url');
    const h = sha256(token);
    const t = this.now();
    user.tokens = user.tokens.filter((tok) => tok.expiresAt > t);
    user.tokens.push({ hash: h, expiresAt: t + TOKEN_TTL_MS });
    while (user.tokens.length > MAX_TOKENS) this.byToken.delete(user.tokens.shift()!.hash);
    this.byToken.set(h, key);
    return token;
  }
}

/** 클라이언트에 보내는 프로필: 관리자 표시 + 관리자는 모든 스킨 */
function present(u: StoredUser, guilds?: Record<string, StoredGuild>): Profile {
  const p = clone(u.profile);
  const g = u.guild ? guilds?.[u.guild] : undefined;
  if (g) p.guild = g.name;
  else delete p.guild;
  if (ADMIN_USERNAMES.has(u.username.toLowerCase())) {
    p.admin = true;
    p.skins = SKINS.map((s) => s.id);
  } else {
    delete p.admin;
    if (p.skins) p.skins = p.skins.filter(isReleasedId); // 미출시 스킨은 일반 계정에 보이지 않는다
  }
  return p;
}

function isAdmin(u: StoredUser): boolean {
  return ADMIN_USERNAMES.has(u.username.toLowerCase());
}

function isReleasedId(skinId: string): boolean {
  const skin = getSkin(skinId);
  return !!skin && isSkinReleased(skin);
}

/** 관리자는 모든 스킨(미출시 포함), 일반 계정은 가진 출시 스킨만 */
function owns(u: StoredUser, skinId: string): boolean {
  return isAdmin(u) || (!!u.profile.skins?.includes(skinId) && isReleasedId(skinId));
}

function clone(p: Profile): Profile {
  return JSON.parse(JSON.stringify(p)) as Profile;
}

/** 새 캐릭터가 추가되거나 필드가 빠진 저장본을 지금 모양으로 */
function normalizeProfile(p: Partial<Profile> | undefined, nickname: string): Profile {
  const def = defaultProfile(nickname);
  const merged: Profile = { ...def, ...(p ?? {}), name: nickname, fighters: { ...def.fighters, ...(p?.fighters ?? {}) } };
  if (!FIGHTERS.some((f) => f.id === merged.selected)) merged.selected = def.selected;
  // 진화(2.1.0): 옛 저장본에는 없다 → 빈 값. 모르는 파이터·음수·중복은 버린다
  // (2.1.0에 잠깐 있던 파이터 개별 코인 fighterCoins는 2.1.2에서 없어졌다: 옛 저장본에 남아 있으면 버린다)
  delete (merged as { fighterCoins?: unknown }).fighterCoins;
  merged.evolved = FIGHTERS.map((f) => f.id).filter((id) => Array.isArray(p?.evolved) && p.evolved.includes(id));
  return merged;
}

/**
 * 같은 IP의 로그인 실패 제한: windowMs 안에 maxFailures번 틀리면 window가 끝날 때까지 rate_limited.
 * 성공하면 그 IP의 실패 기록을 지운다. 가입은 IP당 windowMs에 maxSignups번까지.
 */
export class RateLimiter {
  private readonly failures = new Map<string, number[]>();
  private readonly signups = new Map<string, number[]>();

  constructor(
    private readonly maxFailures = 5,
    private readonly windowMs = 10 * 60 * 1000,
    private readonly maxSignups = 10,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(map: Map<string, number[]>, ip: string): number[] {
    const t = this.now();
    const list = (map.get(ip) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length) map.set(ip, list);
    else map.delete(ip);
    return list;
  }

  loginBlocked(ip: string): boolean {
    return this.recent(this.failures, ip).length >= this.maxFailures;
  }
  loginFailed(ip: string) {
    this.recent(this.failures, ip);
    this.failures.set(ip, [...(this.failures.get(ip) ?? []), this.now()]);
  }
  loginOk(ip: string) {
    this.failures.delete(ip);
  }
  signupBlocked(ip: string): boolean {
    return this.recent(this.signups, ip).length >= this.maxSignups;
  }
  signedUp(ip: string) {
    this.signups.set(ip, [...this.recent(this.signups, ip), this.now()]);
  }
  /** 오래된 기록 정리(주기적으로) */
  sweep() {
    for (const ip of [...this.failures.keys()]) this.recent(this.failures, ip);
    for (const ip of [...this.signups.keys()]) this.recent(this.signups, ip);
  }
}
