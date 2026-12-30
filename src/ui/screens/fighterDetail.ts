import { masteryBar } from '../masteryBadge';
import { el } from '../../core/dom';
import type { Screen } from '../../core/screens';
import { FIGHTERS, STAT_MAX, getFighter, type FighterDef, type FighterId } from '../../data/fighters';
import { ShowcaseView } from '../../render/views/showcaseView';
import { equippedSkin, getProfile, isEvolved, onProfileChange, ownsSkin, updateProfile } from '../../state/profile';
import { EVOLUTION_TEXT, EVOLVE_COST } from '../../data/evolution';
import { RARITY_LABEL, SKIN_SHOP_OPEN, getSkin, isSkinReleased, skinsOf } from '../../data/skins';
import { accountErrorCode, accountErrorText, buySkin, equipSkin, evolveFighter, getAccount, upgradeFighter } from '../account/accountApi';
import { MAX_POWER, powerMult, upgradeCost } from '../../data/power';
import { sfx } from '../../audio/sfx';
import type { AppContext } from '../context';
import { toast } from '../overlays/toast';
import { attachDrag, button, header, iconEl, roleChip, txt } from '../widgets';

function rangeLabel(r: number) {
  if (r < 3.5) return '아주 짧음';
  if (r < 5.6) return '짧음';
  if (r < 6.65) return '보통';
  return '김';
}
function speedLabel(s: number) {
  if (s < 2.27) return '느림';
  if (s < 2.46) return '보통';
  return '빠름';
}

/** 막대 최댓값: 기준값(STAT_MAX)과 실제 파이터 중 가장 큰 값 중 큰 쪽(신규 파이터가 기준을 넘어도 막대가 100%에서 멈춘다) */
function statMax(key: keyof typeof STAT_MAX): number {
  const value = (f: FighterDef) =>
    key === 'hp' ? f.hp : key === 'speed' ? f.moveSpeed : key === 'range' ? f.attack.range : (f.attack.damageFar ?? f.attack.damage) * f.attack.count;
  return Math.max(STAT_MAX[key], ...FIGHTERS.map(value));
}

/** 캐릭터 상세 화면: 왼쪽 정보, 오른쪽 3D 모델, 오른쪽 아래 선택 버튼 */
export function createFighterDetailScreen(ctx: AppContext) {
  const view = new ShowcaseView({
    fov: 26,
    camPos: [0, 1.35, 8.2],
    lookAtY: 0.95,
    ndcX: 0.4,
    // 손을 떼면 정면(기본 방향)으로 돌아온다. 예전에는 계속 천천히 돌아서(returnToBase: false) 보는 순간에 뒷모습이 나올 수 있었다
    baseYaw: -0.3,
    returnToBase: true,
  });
  let current: FighterId = getProfile().selected;

  const titleName = txt('', 'detail-name');
  const titleRole = el('span', 'detail-role');
  const tagline = el('p', 'detail-tagline');
  const stats = el('div', 'stats panel');
  const masteryHost = el('div', 'mastery-host panel');
  // 레벨(파워) 줄: 지금 레벨 + 레벨 업 버튼(코인)
  const lvNum = txt('1', 'lv-num');
  const lvCost = txt('', 'lv-cost');
  const lvBtn = button('btn-upgrade', [txt('레벨 업', 'lv-btn-label'), el('span', 'lv-cost-row', [iconEl('coin'), lvCost])], () => {
    const p = getProfile();
    const lv = p.fighters[current]?.power ?? 1;
    if (lv >= MAX_POWER) return;
    const id = current;
    void run(() => upgradeFighter(id), `${getFighter(id).name} 레벨 ${lv + 1}!`);
  });
  const lvRow = el('div', 'lv-row panel', [el('span', 'lv-badge', [txt('레벨', 'lv-label'), lvNum, txt(`/ ${MAX_POWER}`, 'lv-max')]), lvBtn]);
  const abilities = el('div', 'abilities');

  // ───── 진화: 이 파이터의 코인 수 + 진화 버튼. 진화했으면 "진화 완료" + 능력 설명 ─────
  const evoName = txt('', 'evo-name');
  const evoCount = txt('', 'evo-count');
  const evoFill = el('i');
  const evoBar = el('span', 'evo-bar', [evoFill]);
  const evoDesc = el('p', 'evo-desc');
  const evoBtnLabel = txt('진화', 'evo-btn-label');
  const evoBtn = button('btn-evolve', [iconEl('evolve'), evoBtnLabel], () => askEvolve());
  const evoDone = el('span', 'evo-done', [iconEl('evolve'), txt('진화 완료')]);
  const evoNote = el('p', 'evo-note');
  const evoHead = el('div', 'evo-head', [iconEl('fighterCoin', 'ico evo-ico'), evoName, evoCount]);
  const evoCard = el('div', 'evo-card panel', [evoHead, evoBar, evoDesc, evoNote, el('div', 'evo-foot', [evoBtn, evoDone])]);
  let evoConfirm: HTMLElement | null = null;
  const closeEvoConfirm = () => {
    evoConfirm?.remove();
    evoConfirm = null;
  };
  const askEvolve = () => {
    const p = getProfile();
    const id = current;
    if (!getAccount()) {
      toast('로그인하면 진화할 수 있어요');
      return;
    }
    if (isEvolved(p, id)) return;
    if (!p.admin && p.coins < EVOLVE_COST) {
      toast(accountErrorText('not_enough_coins'));
      return;
    }
    closeEvoConfirm();
    const name = getFighter(id).name;
    const ov = el('div', 'overlay', [
      el('div', 'confirm-panel panel evo-confirm', [
        txt('진화할까요?', 'cf-title'),
        el('p', 'cf-note', [p.admin ? `${name}을(를) 바로 진화시켜요. (관리자는 무료)` : `코인 ${EVOLVE_COST.toLocaleString()}개로 ${name}을(를) 진화시켜요. 한 번 하면 되돌릴 수 없어요.`]),
        el('div', 'cp-buttons', [
          button('cp-btn is-back', [txt('취소')], () => closeEvoConfirm(), 'back'),
          button('cp-btn is-go evo-confirm-go', [iconEl('evolve'), txt('진화')], () => {
            closeEvoConfirm();
            void evolveNow(id);
          }),
        ]),
      ]),
    ]);
    ov.addEventListener('click', (e) => {
      if (e.target === ov) closeEvoConfirm();
    });
    evoConfirm = ov;
    ctx.overlayLayer.append(ov);
  };
  const evolveNow = async (id: FighterId) => {
    if (busy) return;
    busy = true;
    try {
      await evolveFighter(id);
      sfx('select');
      view.celebrate();
      toast(`${getFighter(id).name} 진화 완료!`);
    } catch (e) {
      const code = accountErrorCode(e);
      toast(code === 'already_owned' ? '이미 진화했어요' : accountErrorText(code));
    } finally {
      busy = false;
      renderEvolution();
    }
  };
  function renderEvolution() {
    const p = getProfile();
    const id = current;
    const done = isEvolved(p, id);
    const have = p.coins;
    const guest = !getAccount();
    evoCard.classList.toggle('is-done', done);
    evoCard.dataset.evolved = done ? '1' : '0';
    evoName.textContent = done ? '진화' : '코인';
    evoCount.textContent = done ? '' : `${p.admin ? '∞' : have.toLocaleString()} / ${EVOLVE_COST.toLocaleString()}`;
    evoFill.style.width = `${p.admin ? 100 : Math.max(0, Math.min(100, (have / EVOLVE_COST) * 100))}%`;
    evoBar.hidden = done;
    evoDesc.textContent = EVOLUTION_TEXT[id];
    evoBtn.hidden = done;
    evoDone.hidden = !done;
    const can = !guest && (!!p.admin || have >= EVOLVE_COST);
    evoBtn.classList.toggle('is-poor', !can);
    evoBtnLabel.textContent = p.admin ? '진화 (무료)' : '진화';
    evoNote.textContent = done ? '' : guest ? '로그인하면 코인으로 진화할 수 있어요.' : can ? '' : '경기를 하고 코인을 모아 보세요.';
    evoNote.hidden = !evoNote.textContent;
  }

  const statRow = (label: string, value: number, max: number, text: string) => {
    const fill = el('i');
    // 막대 최댓값(STAT_MAX)보다 큰 값(ORBIT 사거리 8.5 등)도 칸 밖으로 넘치지 않게 100%로 막는다
    fill.style.width = `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
    return el('div', 'stat-row', [txt(label, 'stat-label'), el('span', 'stat-bar', [fill]), txt(text, 'stat-value')]);
  };
  const abilityCard = (kind: string, name: string, desc: string, cls: string) =>
    el('div', `ability panel ${cls}`, [txt(kind, 'ability-kind'), txt(name, 'ability-name'), el('p', 'ability-desc', [desc])]);

  const selectLabel = txt('선택');
  const selectBtn = button('btn-select', [selectLabel], () => {
    if (getProfile().selected === current) return;
    updateProfile((p) => {
      p.selected = current;
    });
    view.celebrate();
    sfx('select');
    toast(`${getFighter(current).name} 선택!`);
  }, false);

  // ───── 스킨: 기본 + 이 캐릭터의 스킨. 누르면 미리 보고, 가진 것이면 바로 입는다 ─────
  let preview: string | undefined;
  let busy = false;
  const skinBar = el('div', 'skin-bar');
  /** 미출시 스킨은 관리자에게만 보인다 */
  const visibleSkins = (f: FighterId) => skinsOf(f).filter((k) => isSkinReleased(k) || !!getProfile().admin);
  const skinState = (id: string | undefined) => {
    const p = getProfile();
    if (equippedSkin(p, current) === id) return '착용 중';
    if (!id || ownsSkin(p, id)) return '착용';
    const def = skinsOf(current).find((k) => k.id === id)!;
    return SKIN_SHOP_OPEN ? `${def.price} 다이아` : '관리자 전용';
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (!getAccount()) {
      toast('로그인하면 쓸 수 있어요');
      return;
    }
    if (busy) return;
    busy = true;
    try {
      await fn();
      sfx('select');
      toast(ok);
    } catch (e) {
      toast(accountErrorText(accountErrorCode(e)));
    } finally {
      busy = false;
      renderSkins();
    }
  };
  const tapSkin = (id: string | undefined, name: string) => {
    const again = preview === id;
    preview = id;
    view.setFighter(current, preview);
    const p = getProfile();
    if (!id || ownsSkin(p, id)) {
      if (equippedSkin(p, current) !== id) void run(() => equipSkin(current, id ?? null), `${name} 착용!`);
    } else if (again && SKIN_SHOP_OPEN) {
      void run(() => buySkin(id), `${name} 구매!`);
    }
    renderSkins();
  };
  const renderSkins = () => {
    const list = visibleSkins(current);
    skinBar.hidden = list.length === 0;
    if (!list.length) return;
    const chip = (id: string | undefined, name: string) => {
      const rarity = getSkin(id)?.rarity;
      const b = button('skin-chip', [rarity ? txt(RARITY_LABEL[rarity], `skin-rarity is-${rarity}`) : '', txt(name, 'skin-name'), txt(skinState(id), 'skin-state')], () => tapSkin(id, name));
      if (rarity) b.classList.add(`is-${rarity}`);
      b.classList.toggle('is-preview', preview === id);
      b.classList.toggle('is-locked', !!id && !ownsSkin(getProfile(), id));
      return b;
    };
    skinBar.replaceChildren(chip(undefined, '기본'), ...list.map((k) => chip(k.id, k.name)));
  };

  const step = (dir: number) => {
    const i = FIGHTERS.findIndex((f) => f.id === current);
    const next = FIGHTERS[(i + dir + FIGHTERS.length) % FIGHTERS.length]!;
    setFighter(next.id);
  };

  const hit = el('div', 'detail-hit');
  attachDrag(hit, {
    onStart: () => view.setDragging(true),
    onDrag: (dx) => view.rotateBy(dx),
    onEnd: () => view.setDragging(false),
  });

  const root = el('div', 'detail', [
    hit,
    header('', () => ctx.go.fighters()),
    el('div', 'detail-title', [titleName, titleRole]),
    el('div', 'detail-panel', [tagline, lvRow, masteryHost, stats, abilities]),
    evoCard,
    button('btn-arrow arrow-prev', [iconEl('prev')], () => step(-1)),
    button('btn-arrow arrow-next', [iconEl('next')], () => step(1)),
    skinBar,
    selectBtn,
  ]);

  const renderSelect = () => {
    const sel = getProfile().selected === current;
    selectBtn.classList.toggle('is-selected', sel);
    selectLabel.textContent = sel ? '선택됨' : '선택';
  };

  const render = (f: FighterDef) => {
    root.style.setProperty('--c', f.palette.primary);
    document.documentElement.style.setProperty('--fighter', f.palette.primary);
    titleName.textContent = f.name;
    titleRole.replaceChildren(roleChip(f.id));
    tagline.textContent = f.tagline;
    const a = f.attack;
    // 지금 레벨을 반영한 체력·피해량(막대 길이는 기본값 기준)
    const m = powerMult(getProfile().fighters[f.id]?.power);
    const hp = Math.round(f.hp * m);
    const d = Math.round(a.damage * m);
    const dFar = a.damageFar ? Math.round(a.damageFar * m) : 0;
    stats.replaceChildren(
      statRow('체력', f.hp, statMax('hp'), String(hp)),
      statRow(
        '피해량',
        a.curHpRatio ? a.curHpRatio * 4000 : (a.damageFar ?? a.damage) * a.count,
        statMax('damage'),
        a.curHpRatio ? `체력 ${Math.round(a.curHpRatio * 100)}%` : dFar ? `${d}–${dFar}` : a.count > 1 ? `${d} × ${a.count}` : String(d),
      ),
      statRow('사거리', a.range, statMax('range'), rangeLabel(a.range)),
      statRow('이동 속도', f.moveSpeed, statMax('speed'), speedLabel(f.moveSpeed)),
    );
    abilities.replaceChildren(
      abilityCard('기본 공격', a.name, a.description, 'ab-attack'),
      ...(f.soulKit ? [abilityCard('특성', f.soulKit.passiveName, f.soulKit.passiveDescription, 'ab-attack')] : []),
      ...(f.soulKit ?? f.sniperKit ? [abilityCard('스킬', (f.soulKit ?? f.sniperKit)!.skillName, (f.soulKit ?? f.sniperKit)!.skillDescription, 'ab-attack')] : []),
      abilityCard('궁극기', f.super.name, f.super.description, 'ab-super'),
    );
    renderSelect();
    renderLevel();
    renderEvolution();
  };

  function renderLevel() {
    const p = getProfile();
    const lv = p.fighters[current]?.power ?? 1;
    lvNum.textContent = String(lv);
    masteryHost.replaceChildren(masteryBar(p.fighters[current]?.mastery));
    const cost = upgradeCost(lv);
    lvBtn.hidden = cost === null;
    lvCost.textContent = p.admin ? '무료' : String(cost ?? '');
    lvBtn.classList.toggle('is-poor', !p.admin && cost !== null && p.coins < cost);
  }

  const setFighter = (id: FighterId) => {
    current = id;
    preview = equippedSkin(getProfile(), id);
    view.setFighter(id, preview);
    render(getFighter(id));
    renderSkins();
  };

  onProfileChange(() => {
    render(getFighter(current));
    renderSkins();
  });

  const screen: Screen & { setFighter(id: FighterId): void } = {
    el: root,
    bg: 'detail',
    onShow: () => {
      view.faceFront();
      ctx.stage.setView(view);
    },
    onHide: closeEvoConfirm,
    setFighter,
  };
  setFighter(current);
  return screen;
}
