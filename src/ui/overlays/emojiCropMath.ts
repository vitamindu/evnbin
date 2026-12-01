/**
 * 이모지 이미지 자르기 계산(DOM 없음). 화면에는 정사각형 틀(view px)이 있고, 그림을 드래그·확대해서 맞춘다.
 * - 기본 배율: 그림의 짧은 변이 틀을 딱 채운다(cover). zoom ≥ 1 이면 더 확대.
 * - (ox, oy): 그림 가운데가 틀 가운데에서 벗어난 거리(px). 그림이 틀을 항상 덮도록 제한한다.
 */
export interface CropState {
  zoom: number;
  ox: number;
  oy: number;
}

export const CROP_MAX_ZOOM = 4;

/** 화면에서 그림의 배율(원본 1px이 화면 몇 px인가) */
export function cropScale(natW: number, natH: number, view: number, zoom: number): number {
  return (view / Math.min(natW, natH)) * Math.max(1, Math.min(CROP_MAX_ZOOM, zoom));
}

/** 오프셋을 틀을 덮는 범위로 제한한다 */
export function clampCrop(natW: number, natH: number, view: number, c: CropState): CropState {
  const zoom = Math.max(1, Math.min(CROP_MAX_ZOOM, c.zoom));
  const s = cropScale(natW, natH, view, zoom);
  const mx = Math.max(0, (natW * s - view) / 2);
  const my = Math.max(0, (natH * s - view) / 2);
  return { zoom, ox: Math.max(-mx, Math.min(mx, c.ox)), oy: Math.max(-my, Math.min(my, c.oy)) };
}

/** 틀에 보이는 부분이 원본에서 차지하는 정사각형(원본 픽셀) */
export function cropSourceRect(natW: number, natH: number, view: number, c: CropState): { sx: number; sy: number; size: number } {
  const k = clampCrop(natW, natH, view, c);
  const s = cropScale(natW, natH, view, k.zoom);
  const size = view / s;
  const cx = natW / 2 - k.ox / s;
  const cy = natH / 2 - k.oy / s;
  return { sx: cx - size / 2, sy: cy - size / 2, size };
}
