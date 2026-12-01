import { describe, expect, it } from 'vitest';
import { clampCrop, cropSourceRect } from '../../../src/ui/overlays/emojiCropMath';

describe('이모지 자르기 계산', () => {
  it('기본(zoom 1, 가운데)은 짧은 변 전체를 가운데에서 자른다', () => {
    const r = cropSourceRect(400, 200, 260, { zoom: 1, ox: 0, oy: 0 });
    expect(r.size).toBeCloseTo(200);
    expect(r.sx).toBeCloseTo(100);
    expect(r.sy).toBeCloseTo(0);
  });
  it('확대하면 보이는 원본 영역이 작아진다', () => {
    const r = cropSourceRect(200, 200, 260, { zoom: 2, ox: 0, oy: 0 });
    expect(r.size).toBeCloseTo(100);
    expect(r.sx).toBeCloseTo(50);
  });
  it('그림이 틀 밖으로 벗어나지 못한다', () => {
    const c = clampCrop(400, 200, 260, { zoom: 1, ox: 9999, oy: 9999 });
    // 가로로만 여유가 있다: (400*1.3 - 260)/2 = 130
    expect(c.ox).toBeCloseTo(130);
    expect(c.oy).toBe(0);
    const r = cropSourceRect(400, 200, 260, { zoom: 1, ox: 9999, oy: 0 });
    expect(r.sx).toBeGreaterThanOrEqual(-1e-9);
    expect(r.sx + r.size).toBeLessThanOrEqual(400 + 1e-9);
  });
});
