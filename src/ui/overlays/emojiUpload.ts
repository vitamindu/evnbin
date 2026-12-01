import { el } from '../../core/dom';
import { EMOJI_IMAGE_MAX_CHARS, EMOJI_IMAGE_SIZE, EMOJI_NAME_MAX, EMOJI_PRICE_MAX } from '../../data/emojis';
import { accountErrorCode, accountErrorText } from '../account/accountApi';
import { uploadEmoji } from '../account/emojiApi';
import type { AppContext } from '../context';
import { button, txt } from '../widgets';
import { clampCrop, cropScale, cropSourceRect, CROP_MAX_ZOOM, type CropState } from './emojiCropMath';
import { toast } from './toast';

/** 틀(정사각형) 화면 크기(설계 px) */
const VIEW = 260;

/**
 * 이모지 올리기 창: 이미지 파일 고르기 → 틀 안에서 끌어서 위치, 슬라이더로 확대 → 이름·가격 → 올리기.
 * 올리면 96×96 작은 이미지로 줄여 서버에 보낸다. 끝나면 onDone().
 */
export function openEmojiUpload(ctx: AppContext, onDone: () => void) {
  let bmp: ImageBitmap | null = null;
  let crop: CropState = { zoom: 1, ox: 0, oy: 0 };
  let busy = false;

  const canvas = el('canvas', 'ej-canvas') as HTMLCanvasElement;
  canvas.width = canvas.height = VIEW;
  const hint = txt('이미지를 골라 주세요', 'ej-hint');
  const frame = el('div', 'ej-frame', [canvas, hint]);
  const file = el('input') as HTMLInputElement;
  file.type = 'file';
  file.accept = 'image/*';
  file.hidden = true;
  const zoom = el('input', 'ej-zoom') as HTMLInputElement;
  zoom.type = 'range';
  zoom.min = '1';
  zoom.max = String(CROP_MAX_ZOOM);
  zoom.step = '0.01';
  zoom.value = '1';
  zoom.disabled = true;
  const name = el('input', 'set-input ej-name') as HTMLInputElement;
  name.placeholder = '이모지 이름';
  name.maxLength = EMOJI_NAME_MAX;
  const price = el('input', 'set-input ej-price') as HTMLInputElement;
  price.type = 'number';
  price.inputMode = 'numeric';
  price.min = '0';
  price.max = String(EMOJI_PRICE_MAX);
  price.value = '10';
  const submit = button('cp-btn is-go ej-submit', [txt('올리기')], () => void send());

  const draw = () => {
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, VIEW, VIEW);
    if (!bmp) return;
    const s = cropScale(bmp.width, bmp.height, VIEW, crop.zoom);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, VIEW / 2 + crop.ox - (bmp.width * s) / 2, VIEW / 2 + crop.oy - (bmp.height * s) / 2, bmp.width * s, bmp.height * s);
  };

  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try {
      bmp?.close();
      bmp = await createImageBitmap(f);
    } catch {
      toast('이 이미지는 쓸 수 없어요');
      return;
    }
    crop = { zoom: 1, ox: 0, oy: 0 };
    zoom.value = '1';
    zoom.disabled = false;
    hint.hidden = true;
    draw();
  });

  // 끌어서 위치 맞추기
  let drag: { id: number; x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!bmp) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || !bmp || e.pointerId !== drag.id) return;
    // 화면 크기가 바뀌어도 맞도록 설계 px로 환산
    const k = VIEW / canvas.getBoundingClientRect().width;
    crop = clampCrop(bmp.width, bmp.height, VIEW, { ...crop, ox: crop.ox + (e.clientX - drag.x) * k, oy: crop.oy + (e.clientY - drag.y) * k });
    drag.x = e.clientX;
    drag.y = e.clientY;
    draw();
  });
  const end = () => (drag = null);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  zoom.addEventListener('input', () => {
    if (!bmp) return;
    crop = clampCrop(bmp.width, bmp.height, VIEW, { ...crop, zoom: Number(zoom.value) });
    draw();
  });

  /** 틀에 보이는 부분을 96×96으로 줄인 data URL(webp, 용량이 크면 품질을 낮춘다) */
  const render = (): string | null => {
    if (!bmp) return null;
    const r = cropSourceRect(bmp.width, bmp.height, VIEW, crop);
    const out = document.createElement('canvas');
    out.width = out.height = EMOJI_IMAGE_SIZE;
    const g = out.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, r.sx, r.sy, r.size, r.size, 0, 0, EMOJI_IMAGE_SIZE, EMOJI_IMAGE_SIZE);
    for (const q of [0.9, 0.75, 0.55, 0.35]) {
      const url = out.toDataURL('image/webp', q);
      if (url.startsWith('data:image/webp') && url.length <= EMOJI_IMAGE_MAX_CHARS) return url;
    }
    const png = out.toDataURL('image/png');
    return png.length <= EMOJI_IMAGE_MAX_CHARS ? png : null;
  };

  async function send() {
    if (busy) return;
    const image = render();
    const nm = name.value.trim();
    const pr = Math.floor(Number(price.value));
    if (!image) return toast(bmp ? '이미지가 너무 커요. 더 단순한 그림을 써 주세요' : '이미지를 먼저 골라 주세요');
    if (!nm) return toast('이름을 입력해 주세요');
    if (!Number.isFinite(pr) || pr < 0 || pr > EMOJI_PRICE_MAX) return toast(`가격은 0~${EMOJI_PRICE_MAX} 다이아예요`);
    busy = true;
    try {
      await uploadEmoji(nm, pr, image);
      toast('이모지를 올렸어요!');
      close();
      onDone();
    } catch (e) {
      toast(accountErrorCode(e) === 'not_allowed' ? '더 올릴 수 없어요(개수 한도)' : accountErrorText(accountErrorCode(e)));
    } finally {
      busy = false;
    }
  }

  const pickBtn = button('pf-btn ej-pick', [txt('이미지 고르기')], () => file.click());
  const panel = el('div', 'ej-panel panel', [
    txt('이모지 올리기', 'cf-title'),
    el('div', 'ej-body', [
      el('div', 'ej-left', [frame, zoom, pickBtn]),
      el('div', 'ej-right', [
        txt('이름', 'ej-label'),
        name,
        txt('가격(다이아)', 'ej-label'),
        price,
        el('p', 'cf-note', ['누가 사면 그 다이아가 나에게 와요. 0이면 무료예요.']),
      ]),
    ]),
    el('div', 'cp-buttons', [button('cp-btn is-back', [txt('취소')], () => close(), 'back'), submit]),
    file,
  ]);
  const ov = el('div', 'overlay emoji-upload', [panel]);
  ov.addEventListener('click', (e) => {
    if (e.target === ov) close();
  });
  function close() {
    bmp?.close();
    bmp = null;
    ov.remove();
  }
  ctx.overlayLayer.append(ov);
}
