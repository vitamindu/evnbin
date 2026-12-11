// 맵 탑뷰 미리보기 PNG 만들기: node tools/map-preview.mjs <맵파일 id...>  (없으면 전부)  → docs/maps/<id>.png
// 맵 글자(src/data/maps/*.ts의 rows)를 읽어 캔버스에 그린다. 아래 = 팀0(파랑), 위 = 팀1(빨강).
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const dir = new URL('../src/data/maps/', import.meta.url);
const outDir = new URL('../docs/maps/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const maps = [];
for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'index.ts')) {
  const s = readFileSync(new URL(f, dir), 'utf8');
  const id = /id: '([^']+)'/.exec(s)?.[1];
  const name = /name: '([^']+)'/.exec(s)?.[1];
  const theme = /theme: '([^']+)'/.exec(s)?.[1] ?? 'spring';
  const rows = [...s.matchAll(/^\s+'([^']+)',?$/gm)].map((m) => m[1]);
  if (id && rows.length) maps.push({ id, name, theme, rows });
}
const want = process.argv.slice(2);
const todo = want.length ? maps.filter((m) => want.includes(m.id)) : maps;

const PAL = {
  spring: { yard: '#e9d3a0', grass: '#7fc45a', bg: '#000' },
  winter: { yard: '#e4ecf6', grass: '#d2e3f1', bg: '#000' },
  neon: { yard: '#2b2f4a', grass: '#3a2a63', bg: '#000' },
  park: { yard: '#d8c7a0', grass: '#7ea266', bg: '#000' },
};
const b = await chromium.launch();
const p = await b.newPage();
for (const m of todo) {
  const T = 16;
  const png = await p.evaluate(
    ({ m, T, pal }) => {
      const H = m.rows.length;
      const W = Math.max(...m.rows.map((r) => r.length));
      const c = document.createElement('canvas');
      c.width = W * T;
      c.height = H * T;
      const g = c.getContext('2d');
      g.fillStyle = pal.bg;
      g.fillRect(0, 0, c.width, c.height);
      const ch = (x, y) => m.rows[y]?.[x] ?? 'X';
      const walk = (x, y) => !'X'.includes(ch(x, y));
      const grassy = (x, y) => ch(x, y) === ',' || ch(x, y) === 'B';
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const k = ch(x, y);
          if (k === 'X') continue;
          const odd = (x + y) & 1;
          const base = grassy(x, y) ? pal.grass : pal.yard;
          g.fillStyle = base;
          g.fillRect(x * T, y * T, T, T);
          g.fillStyle = odd ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
          g.fillRect(x * T, y * T, T, T);
          if (k === 'g' || k === 'h') {
            g.fillStyle = k === 'g' ? 'rgba(63,140,255,0.55)' : 'rgba(255,79,94,0.55)';
            g.fillRect(x * T, y * T, T, T);
          }
          if (k === 'W') {
            g.fillStyle = '#4aa8e8';
            g.fillRect(x * T, y * T, T, T);
          }
          if (k === 'B') {
            g.fillStyle = m.theme === 'neon' ? '#2fe0b0' : '#2f9a45';
            g.beginPath();
            g.arc(x * T + T / 2, y * T + T / 2, T * 0.46, 0, 7);
            g.fill();
          }
          if (k === '#') {
            g.fillStyle = m.theme === 'neon' ? '#7b4fd0' : '#d98a4a';
            g.fillRect(x * T + 1, y * T + 1, T - 2, T - 2);
            g.fillStyle = 'rgba(255,255,255,0.28)';
            g.fillRect(x * T + 1, y * T + 1, T - 2, 3);
          }
        }
      // 단단한 벽(안쪽): 회색 블록 + 테두리와 이어진 바깥은 검정
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          if (ch(x, y) !== 'X') continue;
          const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => walk(x + dx, y + dy));
          if (!edge) continue;
          g.fillStyle = '#8f98b0';
          g.fillRect(x * T, y * T, T, T);
          g.fillStyle = '#b9c1d6';
          g.fillRect(x * T, y * T, T, 3);
        }
      const dot = (x, y, col, r = 0.4) => {
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc((x + 0.5) * T, (y + 0.5) * T, T * (r + 0.1), 0, 7);
        g.fill();
        g.fillStyle = col;
        g.beginPath();
        g.arc((x + 0.5) * T, (y + 0.5) * T, T * r, 0, 7);
        g.fill();
      };
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const k = ch(x, y);
          if (k === 'A') dot(x, y, '#3f8cff');
          if (k === 'Z') dot(x, y, '#ff4f5e');
          if (k === 'O') dot(x, y, '#f5c542', 0.45);
          if (k === 'C') {
            g.fillStyle = '#7df3ff';
            g.beginPath();
            g.moveTo((x + 0.5) * T, y * T);
            g.lineTo((x + 1) * T, (y + 0.5) * T);
            g.lineTo((x + 0.5) * T, (y + 1) * T);
            g.lineTo(x * T, (y + 0.5) * T);
            g.fill();
          }
        }
      return c.toDataURL('image/png');
    },
    { m, T, pal: PAL[m.theme] ?? PAL.spring },
  );
  const out = new URL(`${m.id}.png`, outDir);
  (await import('node:fs')).writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
  console.log('저장', out.pathname);
}
await b.close();
