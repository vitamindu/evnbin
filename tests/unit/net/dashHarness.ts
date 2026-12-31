/**
 * 온라인 돌진 측정 장치(결정적, 시간·네트워크 모두 가짜).
 *
 * 진짜 서버 경기(server/match.ts의 Match)와 진짜 클라이언트 세션(OnlineSession)을 가짜 시계 하나로 돌린다.
 *  - 입력·snap은 단방향 지연 latencyMs(+지터)로 전달된다. 서버는 33.3ms마다 한 틱을 진행한다.
 *  - 화면(BattleView)은 가짜: 렌더러가 하는 일(틱 사이 prev→curr 보간, 카메라 추적)을 같은 함수로 흉내 내서
 *    "프레임마다 화면에 그려지는 내 캐릭터 위치"와 "카메라 초점"을 기록한다.
 */
import { Match } from '../../../server/match';
import type { FighterId } from '../../../src/data/fighters';
import { TICK_DT, type Aim, type EntityId, type Fighter, type SimView, type Vec2 } from '../../../src/game/types';
import { Grid, circleBlocked } from '../../../src/game/world';
import { getMap } from '../../../src/data/maps';
import { toWireAim } from '../../../src/net/wire';
import { OnlineSession } from '../../../src/net/onlineSession';
import type { ClientMsg, ServerMsg } from '../../../src/net/protocol';
import type { BattleView } from '../../../src/render/battle/battleView';
import { lerpPos, nextPrev } from '../../../src/render/battle/tickInterp';

export interface Frame {
  /** 가짜 시각(ms) */
  ms: number;
  /** 이 프레임에 걸린 시간(s) */
  dt: number;
  /** 서버의 지금 틱 */
  serverTick: number;
  /** 서버에서의 내 행동 */
  action: string | null;
  /** 화면에 그려진 내 캐릭터 위치 */
  shown: Vec2;
  /** 카메라 초점(추적 지연 포함) */
  cam: Vec2;
}

export interface RunOptions {
  fighter: FighterId;
  /** 단방향 지연(ms). 왕복 = 2배 */
  latencyMs: number;
  /** 단방향 지연의 무작위 변동(±ms, 도착 순서는 유지) */
  jitterMs?: number;
  /** 화면 주사율 */
  hz?: number;
  /** 총 시간(ms) */
  durationMs: number;
  /** 입력 시각(ms)과 종류 */
  script: { atMs: number; type: 'skill' | 'attack' | 'super'; aim: Aim }[];
  /** 돌진하는 쪽: 'self' = 내 캐릭터(예측 경로), 'other' = 상대 캐릭터를 내가 보는 장면(원격 보간 경로) */
  dasher?: 'self' | 'other';
  /** false면 내 돌진을 예측하지 않는다(수정 전 동작) */
  predictDash?: boolean;
  /** 이동 스틱을 잡고 있는 구간(ms)과 방향(내 캐릭터 돌진일 때만) */
  hold?: { fromMs: number; toMs: number; vec: Vec2 };
  /** 서버 상태를 만지는 시험용 손잡이(경기 시작 전, 한 번). dasher = 돌진하는 쪽, target = 상대 */
  setup?: (match: Match, dasher: Fighter, target: Fighter) => void;
  /** 매 서버 틱 전(쿨타임 지우기 등) */
  beforeServerTick?: (match: Match, me: Fighter) => void;
  /** 화면 프레임마다(세션이 그리는 상태 확인용) */
  onFrame?: (session: OnlineSession, serverTick: number) => void;
}

export interface RunResult {
  frames: Frame[];
  match: Match;
  session: OnlineSession;
  /** 서버가 돌진(dash·chainDash·queenDash) 중이던 틱 구간 */
  dashTicks: { first: number; last: number } | null;
}

const MAP_ID = 'blossom-arena';

/** 지름 0.5 원이 dist 타일 막히지 않고 지나가는 시작점과 방향(맵 가운데부터 찾는다) */
export function openRun(dist: number): { spot: Vec2; dir: number } {
  const grid = new Grid(getMap(MAP_ID));
  const c = { x: grid.width / 2, y: grid.height / 2 };
  const cand: Vec2[] = [];
  for (let y = 2; y < grid.height - 2; y++) for (let x = 2; x < grid.width - 2; x++) cand.push({ x: x + 0.5, y: y + 0.5 });
  cand.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
  for (const s of cand) {
    for (let i = 0; i < 8; i++) {
      const dir = (i * Math.PI) / 4;
      let ok = true;
      // 출발 앞뒤로도 여유(카메라·되감김 측정이 벽에 막히지 않게)
      for (let t = -1; t <= dist + 1 && ok; t += 0.05) ok = !circleBlocked(grid, s.x + Math.cos(dir) * t, s.y + Math.sin(dir) * t, 0.5);
      if (ok) return { spot: s, dir };
    }
  }
  throw new Error('no open run');
}

const DASH = new Set(['dash', 'chainDash', 'queenDash']);

export function runOnline(opts: RunOptions): RunResult {
  const hz = opts.hz ?? 90;
  const toServer: { arrive: number; msg: Extract<ClientMsg, { t: 'input' }> }[] = [];
  const toClient: { arrive: number; data: string }[] = [];
  let now = 0;
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  /** 지연(도착 순서는 유지) */
  let lastToServer = 0;
  let lastToClient = 0;
  const delay = () => opts.latencyMs + (opts.jitterMs ? (rnd() * 2 - 1) * opts.jitterMs : 0);

  const other = opts.dasher === 'other';
  const match = new Match(
    {
      seed: 5,
      mapId: MAP_ID,
      mode: 'teamfight',
      roster: [
        { playerId: 'a', name: 'A', team: 0, fighterId: other ? 'rivet' : opts.fighter, bot: false },
        { playerId: 'b', name: 'B', team: 1, fighterId: other ? opts.fighter : 'rivet', bot: false },
      ],
    },
    {
      send: (pid, data) => {
        if (pid !== 'a') return;
        const arrive = Math.max(lastToClient, now + delay());
        lastToClient = arrive;
        toClient.push({ arrive, data });
      },
      isConnected: () => true,
      onEnd: () => {},
    },
  );
  const me = match.sim.units[0] as Fighter;
  const enemy = match.sim.units[1] as Fighter;
  opts.setup?.(match, other ? enemy : me, other ? me : enemy);
  // 상대는 가만히 서 있는다(입력 없음 = 멈춤)

  const frames: Frame[] = [];
  let tickN = 0;
  let shownPrev: Vec2 = { ...me.pos };
  let shownCurr: Vec2 = { ...me.pos };
  let alphaNow = 1;
  const cam: Vec2 = { ...me.pos };
  let camInit = false;
  let lastFrameMs = 0;
  let lastAlpha = 0;
  void lastAlpha;

  const myId: EntityId = other ? enemy.id : me.id;
  const fakeView = {
    scene: {},
    camera: {},
    snapshot(s: SimView) {
      const u = s.getUnit(myId);
      if (!u) return;
      shownPrev = nextPrev(shownCurr, u.pos);
      shownCurr = { ...u.pos };
    },
    applyEvents() {},
    frame(_t: number, _dt: number, alpha: number) {
      alphaNow = alpha;
    },
    resize() {},
    dispose() {},
  };

  const transport = {
    connected: true,
    send(msg: ClientMsg) {
      if (msg.t !== 'input') return;
      const arrive = Math.max(lastToServer, now + delay());
      lastToServer = arrive;
      toServer.push({ arrive, msg });
    },
  };

  const session = new OnlineSession(match.info, 'a', transport, { createView: () => fakeView as unknown as BattleView, now: () => now, predictDash: opts.predictDash ?? true });

  const SERVER_TICK_MS = 1000 / 30;
  let nextServerTick = 7;
  const frameMs = 1000 / hz;
  let nextFrame = 3;
  let scriptIdx = 0;
  let bSeq = 0;
  const script = [...opts.script].sort((a, b) => a.atMs - b.atMs);
  const STEP = 0.25;

  for (now = 0; now < opts.durationMs; now += STEP) {
    // 서버로 도착한 입력
    while (toServer.length && toServer[0]!.arrive <= now) match.pushInput('a', toServer.shift()!.msg);
    // 서버 틱
    while (now >= nextServerTick) {
      opts.beforeServerTick?.(match, match.sim.units[other ? 1 : 0] as Fighter);
      match.step();
      nextServerTick += SERVER_TICK_MS;
    }
    // 클라이언트로 도착한 snap
    while (toClient.length && toClient[0]!.arrive <= now) {
      const m = JSON.parse(toClient.shift()!.data) as ServerMsg;
      if (m.t === 'snap') session.receiveSnap(m.snap);
    }
    // 화면 프레임
    if (now >= nextFrame) {
      while (scriptIdx < script.length && script[scriptIdx]!.atMs <= now) {
        const s = script[scriptIdx++]!;
        if (other) {
          const w = toWireAim(s.aim);
          match.pushInput('b', { t: 'input', seq: ++bSeq, move: { x: 0, y: 0 }, ...(s.type === 'skill' ? { skill: w } : s.type === 'attack' ? { attack: w } : { super: w }) });
        } else if (s.type === 'skill') session.queueSkill(s.aim);
        else if (s.type === 'attack') session.queueAttack(s.aim);
        else session.queueSuper(s.aim);
      }
      if (opts.hold) session.controls.move = now >= opts.hold.fromMs && now < opts.hold.toMs ? { ...opts.hold.vec } : { x: 0, y: 0 };
      const dt = (now - lastFrameMs) / 1000;
      lastFrameMs = now;
      session.update(now / 1000, Math.min(0.1, dt));
      if (session.isStarted) {
        opts.onFrame?.(session, match.sim.tick);
        const shown = lerpPos(shownPrev, shownCurr, alphaNow);
        const goal = shown;
        if (!camInit) {
          cam.x = goal.x;
          cam.y = goal.y;
          camInit = true;
        } else {
          const k = 1 - Math.exp(-dt * 8);
          cam.x += (goal.x - cam.x) * k;
          cam.y += (goal.y - cam.y) * k;
        }
        const f = match.sim.units[other ? 1 : 0] as Fighter;
        frames.push({ ms: now, dt, serverTick: match.sim.tick, action: f.action ? f.action.kind : null, shown, cam: { ...cam } });
      }
      nextFrame += frameMs;
      tickN++;
    }
  }
  void tickN;
  void TICK_DT;

  let first = -1;
  let last = -1;
  for (const f of frames) if (f.action && DASH.has(f.action)) {
    if (first < 0) first = f.serverTick;
    last = f.serverTick;
  }
  return { frames, match, session, dashTicks: first < 0 ? null : { first, last } };
}

/** 화면에서 한 프레임에 이만큼도 못 움직이면 멈춘 것으로 센다 */
export const STALL_TILES = 0.005;

export interface Metrics {
  /** 움직임이 시작된 뒤 총 이동의 97%에 닿을 때까지의 프레임 수(움직임 창) */
  frames: number;
  /** 움직임 창의 길이(ms) */
  windowMs: number;
  /** 진행 방향과 반대로 움직인 프레임 수 / 가장 크게 뒤로 간 거리(타일) */
  reversals: number;
  maxBackwards: number;
  /** 움직임 창 안에서 한 프레임 이동이 STALL_TILES(0.005타일 = 화면에서 1px 안팎) 미만인 프레임 수(멈춤) */
  stalls: number;
  /** 한 프레임에 총 이동의 몇 %를 움직였는가의 최댓값(고르면 프레임 수의 역수 근처) */
  maxStepPct: number;
  /** 총 이동 거리(타일) */
  total: number;
  /** 서버 보정 횟수와 최대 보정(타일) */
  corrections: number;
  maxCorrection: number;
  /** 스킬을 누른 순간부터 화면이 움직이기 시작할 때까지(ms) */
  startLagMs: number;
  /** 카메라 초점의 한 프레임 최대 이동(타일)과 되돌아간 프레임 수 */
  camMaxStep: number;
  camReversals: number;
}

/**
 * 돌진 방향 dir 기준의 화면 움직임을 측정한다. 구간 = 스킬 입력 시각(fromMs)부터 untilMs까지.
 */
export function measure(res: RunResult, dir: number, fromMs: number, untilMs: number): Metrics {
  const fr = res.frames.filter((f) => f.ms >= fromMs && f.ms <= untilMs);
  const ux = Math.cos(dir);
  const uy = Math.sin(dir);
  const steps: number[] = [];
  const along: number[] = [];
  let reversals = 0;
  let maxBack = 0;
  let camMax = 0;
  let camRev = 0;
  for (let i = 1; i < fr.length; i++) {
    const a = fr[i - 1]!;
    const b = fr[i]!;
    const al = (b.shown.x - a.shown.x) * ux + (b.shown.y - a.shown.y) * uy;
    along.push(al);
    steps.push(Math.hypot(b.shown.x - a.shown.x, b.shown.y - a.shown.y));
    if (al < -1e-4) {
      reversals++;
      maxBack = Math.max(maxBack, -al);
    }
    const ca = (b.cam.x - a.cam.x) * ux + (b.cam.y - a.cam.y) * uy;
    camMax = Math.max(camMax, Math.hypot(b.cam.x - a.cam.x, b.cam.y - a.cam.y));
    if (ca < -1e-4) camRev++;
  }
  const total = along.reduce((s, v) => s + v, 0);
  const firstIdx = steps.findIndex((s) => s > 2e-3);
  let acc = 0;
  let endIdx = firstIdx;
  for (let i = Math.max(0, firstIdx); i < along.length; i++) {
    acc += along[i]!;
    endIdx = i;
    if (acc >= total * 0.97) break;
  }
  const win = firstIdx < 0 ? [] : steps.slice(firstIdx, endIdx + 1);
  return {
    frames: win.length,
    windowMs: firstIdx < 0 ? 0 : fr[endIdx + 1]!.ms - fr[firstIdx]!.ms,
    reversals,
    maxBackwards: maxBack,
    stalls: win.filter((s) => s < STALL_TILES).length,
    maxStepPct: total > 0 ? (Math.max(0, ...steps) / total) * 100 : 0,
    total,
    corrections: res.session.stats.corrections,
    maxCorrection: res.session.stats.maxCorrection,
    startLagMs: firstIdx < 0 ? -1 : fr[firstIdx + 1]!.ms - fromMs,
    camMaxStep: camMax,
    camReversals: camRev,
  };
}
