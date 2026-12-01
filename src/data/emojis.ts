/**
 * 이모지 규칙 상수. 서버·클라이언트가 같이 쓴다(DOM·Three.js 없음).
 * - 기본 이모지(무료): id가 'b0'~ 로 시작하는 글자. 누구나 쓴다.
 * - 올린 이모지: 서버가 정한 id(e로 시작). 올린 사람이 값을 정하고, 산 사람만 쓴다. 올린 사람은 자동으로 가진다.
 */
export const BUILTIN_EMOJIS: readonly string[] = ['😀', '😂', '😡', '😭', '👍', '🔥', '❤️', '😎'];
export const builtinId = (i: number): string => `b${i}`;
export const isBuiltinId = (id: string): boolean => /^b\d{1,2}$/.test(id) && Number(id.slice(1)) < BUILTIN_EMOJIS.length;
export const builtinChar = (id: string): string | null => (isBuiltinId(id) ? BUILTIN_EMOJIS[Number(id.slice(1))]! : null);

/** 머리 위에 떠 있는 시간(초). 이 동안 다시 보내면 새것으로 바뀐다 */
export const EMOJI_SHOW_SEC = 2.5;
/** 서버가 같은 사람의 이모지를 받아주는 최소 간격(버튼은 3초 잠긴다)(ms) */
export const EMOJI_COOLDOWN_MS = 2500;
/** 클라이언트 버튼 비활성 시간(ms). 서버 간격보다 길어서 통신 지연이 있어도 서버가 거절하지 않는다 */
export const EMOJI_BUTTON_LOCK_MS = 3000;

/** 올린 이모지 이미지: 정사각형 픽셀 크기와 data URL 최대 길이 */
export const EMOJI_IMAGE_SIZE = 96;
export const EMOJI_IMAGE_MAX_CHARS = 30_000;
export const EMOJI_NAME_MAX = 10;
export const EMOJI_PRICE_MAX = 100_000;
/** 한 사람이 올릴 수 있는 개수, 서버 전체 개수 */
export const EMOJI_PER_USER_MAX = 8;
export const EMOJI_TOTAL_MAX = 400;
