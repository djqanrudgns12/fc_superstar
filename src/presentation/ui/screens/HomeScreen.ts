import { APP_META } from '../../../shared/config/appMeta';
import { gameStore } from '../../../infrastructure/stores/gameStore';
import { formatCoins, showToast } from '../components';
import {
  openJumbotronEditorModal,
  isJumbotronAdminUnlocked,
  verifyJumbotronAdminPassword,
  lockJumbotronAdmin,
} from '../JumbotronModal';
import { resolvePlayerVisualProfile } from '../../scenes/PlayerAppearance';
import type { StadiumTimeOfDay } from '../../../shared/types/index';

/* ── Custom Crisp Vector SVG Icons (Replaces all system emojis) ── */
const HOME_SVGS = {
  coin: `
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none">
      <circle cx="10" cy="10" r="8" fill="rgba(184,155,104,0.2)" stroke="#B89B68" stroke-width="1.8"/>
      <circle cx="10" cy="10" r="5" stroke="#B89B68" stroke-width="1.1" stroke-dasharray="2 1.5"/>
    </svg>
  `,
  star: `
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none">
      <path d="M10 2.2l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.18l-4.7 2.47.9-5.23-3.8-3.7 5.25-.76L10 2.2z" fill="rgba(184,155,104,0.28)" stroke="#B89B68" stroke-width="1.5" stroke-linejoin="round"/>
    </svg>
  `,
  kickoffPlay: `
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="9.5" stroke="rgba(255,252,247,0.7)"/>
      <polygon points="10,8.2 16.5,12 10,15.8" fill="currentColor" stroke="none"/>
    </svg>
  `,
  match: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.2"/>
      <line x1="12" y1="4.5" x2="12" y2="19.5"/>
      <circle cx="12" cy="12" r="3.2"/>
      <path d="M2.5 9h3v6h-3M21.5 9h-3v6h3"/>
    </svg>
  `,
  training: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 4l5.2 14.5H6.8L12 4z"/>
      <line x1="8.7" y1="13" x2="15.3" y2="13"/>
      <line x1="10" y1="9.2" x2="14" y2="9.2"/>
      <line x1="4.5" y1="18.5" x2="19.5" y2="18.5"/>
    </svg>
  `,
  shop: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M16 3l4 4-4 4"/>
      <line x1="4" y1="7" x2="20" y2="7"/>
      <path d="M8 21l-4-4 4-4"/>
      <line x1="20" y1="17" x2="4" y2="17"/>
    </svg>
  `,
  squad: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8.5 3.5L12 6l3.5-2.5 4.5 2.5-2 4.5-2.5-1V20h-7V9.5L6 10.5 4 6l4.5-2.5z"/>
      <line x1="10" y1="12.5" x2="14" y2="12.5"/>
    </svg>
  `,
  acquisition: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/>
      <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>
      <line x1="12" y1="14" x2="12" y2="19"/>
      <line x1="8" y1="19" x2="16" y2="19"/>
    </svg>
  `,
  history: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <line x1="4" y1="20" x2="20" y2="20"/>
      <rect x="6" y="12" width="3" height="8" rx="0.8"/>
      <rect x="11" y="8" width="3" height="12" rx="0.8"/>
      <rect x="16" y="4" width="3" height="16" rx="0.8"/>
    </svg>
  `,
  database: `
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="10" cy="4.8" rx="6.5" ry="2.6"/>
      <path d="M3.5 4.8v10.4c0 1.44 2.9 2.6 6.5 2.6s6.5-1.16 6.5-2.6V4.8"/>
      <path d="M3.5 10c0 1.44 2.9 2.6 6.5 2.6s6.5-1.16 6.5-2.6"/>
    </svg>
  `,
  settings: `
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="10" cy="10" r="2.8"/>
      <path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M15.3 4.7L14 6M6 14l-1.3 1.3"/>
    </svg>
  `,
  sunDay: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="4.2" fill="rgba(212,175,55,0.22)"/>
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>
    </svg>
  `,
  sunNoon: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="5" fill="rgba(245,197,66,0.32)"/>
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>
    </svg>
  `,
  moonNight: `
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M19.5 14.2A7.5 7.5 0 0 1 9.8 4.5a7.5 7.5 0 1 0 9.7 9.7z" fill="rgba(125,162,224,0.24)"/>
      <circle cx="17.5" cy="6.5" r="0.9" fill="currentColor" stroke="none"/>
      <circle cx="19.8" cy="9.4" r="0.7" fill="currentColor" stroke="none"/>
    </svg>
  `,
  goldenBall: `
    <svg viewBox="0 0 48 48" width="46" height="46" fill="none">
      <defs>
        <radialGradient id="goldBallGrad" cx="35%" cy="30%" r="68%">
          <stop offset="0%" stop-color="#FFF5BF"/>
          <stop offset="48%" stop-color="#E5B942"/>
          <stop offset="100%" stop-color="#8A6112"/>
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="20" fill="url(#goldBallGrad)" stroke="#75510C" stroke-width="2"/>
      <polygon points="24,14 31,19 28.5,27.5 19.5,27.5 17,19" fill="rgba(95,62,8,0.68)"/>
      <path d="M24 14V4.5M31 19l9.5-3M28.5 27.5l6.5 9M19.5 27.5l-6.5 9M17 19l-9.5-3" stroke="rgba(117,81,12,0.55)" stroke-width="1.6"/>
      <ellipse cx="17.5" cy="14" rx="4.5" ry="2.6" transform="rotate(-24 17.5 14)" fill="rgba(255,255,255,0.62)"/>
    </svg>
  `,
};

export function renderHomeScreen(container: HTMLElement): void {
  const state = gameStore.getState();
  const team = state.team;
  const teamOvr = state.getTeamOverall();
  const ownedPlayers = state.getOwnedPlayers();
  const totalMatches = team.wins + team.losses + team.draws;
  const winRate = totalMatches > 0 ? Math.round((team.wins / totalMatches) * 100) : 0;
  const apRatio = Math.min(100, Math.round((team.acquisitionPoints / 10) * 100));

  // Top 3 star players from roster to showcase on the Home dashboard
  const topStars = [...ownedPlayers]
    .sort((a, b) => b.overall - a.overall)
    .slice(0, 3);

  container.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'home-dashboard';

  // ── 1. Top Club Header & Resource Pill Bar ──
  const topHeader = document.createElement('header');
  topHeader.className = 'home-topbar';
  topHeader.innerHTML = `
    <div class="home-brand">
      <button type="button" class="home-crest ${state.goldenBallActive ? 'home-crest-golden' : ''}" id="home-btn-crest" title="${state.goldenBallActive ? '황금 축구공 활성화 중' : APP_META.name}">
        <img class="home-crest-img" src="${APP_META.iconUrl}" alt="${APP_META.name}" width="42" height="42" decoding="async" />
      </button>
      <div>
        <div class="home-brand-sub">OFFICIAL CLUBHOUSE</div>
        <div class="home-brand-title-row">
          <h1 class="home-brand-title">${APP_META.name}</h1>
          <span class="home-version-pill num">${APP_META.displayVersion}</span>
        </div>
      </div>
    </div>
    <div class="home-wallet">
      <div class="home-wallet-chip" title="보유 코인">
        <span class="home-wallet-icon">${HOME_SVGS.coin}</span>
        <span class="num" id="home-wallet-coins-val">${formatCoins(team.coins)}</span>
      </div>
      <div class="home-wallet-chip home-wallet-ap" title="선수 획득도 (10 달성 시 영입 가능)">
        <span class="home-wallet-icon">${HOME_SVGS.star}</span>
        <span class="num">${team.acquisitionPoints}<small>/10</small></span>
      </div>
      <button type="button" class="home-wallet-chip" id="home-btn-local-db" title="로컬 DB & 캐시 관리 (백업/복원)" style="cursor:pointer;">
        <span class="home-wallet-icon">${HOME_SVGS.database}</span>
        <span>DB</span>
      </button>
      <button type="button" class="home-wallet-chip home-wallet-settings" id="home-btn-settings" title="경기장 환경 설정 (낮 / 정오 / 밤)" style="cursor:pointer;">
        <span class="home-wallet-icon">${HOME_SVGS.settings}</span>
        <span>설정</span>
      </button>
    </div>
  `;
  wrapper.appendChild(topHeader);

  // ── Easter Egg #1: Rapid-tap Club Crest (7 taps) -> Secret Owner Fund + Golden Ball ──
  let crestTapCount = 0;
  let crestLastTapAt = 0;
  const crestBtn = topHeader.querySelector('#home-btn-crest') as HTMLButtonElement | null;
  crestBtn?.addEventListener('click', () => {
    const now = Date.now();
    if (now - crestLastTapAt > 1600) {
      crestTapCount = 0;
    }
    crestLastTapAt = now;
    crestTapCount++;

    crestBtn.classList.remove('home-crest-pulse');
    void crestBtn.offsetWidth;
    crestBtn.classList.add('home-crest-pulse');

    if (crestTapCount === 5) {
      showToast('엠블럼에서 은은한 황금빛이 감돕니다...', 'warning');
      return;
    }

    if (crestTapCount >= 7) {
      crestTapCount = 0;
      const res = gameStore.getState().triggerCrestEasterEgg();
      crestBtn.classList.toggle('home-crest-golden', res.goldenBallActive);
      crestBtn.title = res.goldenBallActive ? '황금 축구공 활성화 중' : APP_META.name;

      const coinValEl = topHeader.querySelector('#home-wallet-coins-val');
      if (coinValEl) {
        coinValEl.textContent = formatCoins(gameStore.getState().team.coins);
      }

      if (res.firstUnlock) {
        showEasterEggModal(res.bonusCoins);
      } else if (res.goldenBallActive) {
        showToast('[이스터에그] 황금 축구공 & 불꽃 슛 모드가 활성화되었습니다!', 'success');
      } else {
        showToast('황금 축구공 모드가 비활성화되었습니다. (기본 매치볼 사용)', 'warning');
      }
    }
  });

  function showEasterEggModal(bonusCoins: number) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal-content" style="max-width:420px;text-align:center;">
        <div class="easter-egg-badge">SECRET OWNER EASTER EGG</div>
        <div class="easter-egg-icon-wrap">${HOME_SVGS.goldenBall}</div>
        <div class="modal-title" style="margin-bottom:8px;">시크릿 구단주 모드 해금!</div>
        <p style="font-size:13.5px;color:var(--color-text-muted);line-height:1.6;margin-bottom:16px;">
          클럽 엠블럼에 숨겨진 비밀을 발견하셨습니다.<br/>
          <strong>비밀 운영 자금 +${formatCoins(bonusCoins)} C</strong>가 지급되었으며,<br/>
          경기장에서 <strong>황금 축구공 &amp; 불꽃 슛</strong> 연출이 활성화됩니다.
        </p>
        <div style="font-size:11.5px;color:#7A5E2D;background:rgba(184,155,104,0.14);border:1px solid rgba(184,155,104,0.35);border-radius:12px;padding:9px 12px;margin-bottom:18px;">
          TIP: 엠블럼을 다시 7번 연타하면 황금 축구공을 언제든 켜고 끌 수 있습니다.
        </div>
        <button type="button" class="btn btn-accent btn-block" id="close-easter-egg-modal">확인</button>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#close-easter-egg-modal')?.addEventListener('click', () => modal.remove());
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.remove();
    });
  }

  topHeader.querySelector('#home-btn-local-db')?.addEventListener('click', () => {
    void showLocalDbModal();
  });

  topHeader.querySelector('#home-btn-settings')?.addEventListener('click', () => {
    showSettingsModal();
  });

  // ── 2. Hero Matchday Banner Card (Primary CTA -> 'formation') ──
  const heroCard = document.createElement('section');
  heroCard.className = 'home-hero-card';
  heroCard.innerHTML = `
    <div class="home-hero-PitchBg"></div>
    <div class="home-hero-layout">
      <div class="home-hero-main">
        <div class="home-hero-top">
          <div>
            <span class="home-hero-badge">MATCH DAY LIVE</span>
            <h2 class="home-hero-club">${team.name}</h2>
            <div class="home-hero-meta">
              <span>포메이션 <strong>${team.formation}</strong></span>
              <span>•</span>
              <span>보유 선수 <strong>${team.roster.length}명</strong></span>
              <span>•</span>
              <span class="num">${team.wins}승 ${team.draws}무 ${team.losses}패 (승률 ${winRate}%)</span>
            </div>
          </div>
          <div class="home-ovr-emblem home-ovr-mobile">
            <span class="home-ovr-label">TEAM OVR</span>
            <strong class="home-ovr-value num">${teamOvr}</strong>
          </div>
        </div>

        <div class="home-hero-stars">
          ${topStars
            .map((p) => {
              const prof = resolvePlayerVisualProfile(p.id, p.position);
              return `
                <div class="home-star-pill">
                  <span class="home-star-num num">#${prof.jerseyNumber}</span>
                  <span class="home-star-name">${p.name}</span>
                  <span class="home-star-pos">${p.position}</span>
                  <span class="home-star-ovr num">OVR ${p.overall}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="home-hero-side">
        <div class="home-ovr-emblem home-ovr-desktop">
          <span class="home-ovr-label">TEAM OVR</span>
          <strong class="home-ovr-value num">${teamOvr}</strong>
        </div>
        <div class="home-hero-actions">
          <button class="btn btn-accent home-kickoff-btn" id="home-btn-kickoff">
            <span class="home-kickoff-left">
              ${HOME_SVGS.kickoffPlay}
              <span>경기 시작 (포메이션 & 킥오프)</span>
            </span>
            <span class="home-kickoff-arrow">→</span>
          </button>
        </div>
      </div>
    </div>
  `;
  wrapper.appendChild(heroCard);

  heroCard.querySelector('#home-btn-kickoff')?.addEventListener('click', () => {
    gameStore.getState().navigate('formation');
  });

  // ── 3. Main Menu Bento Grid (Preserves all 6 original menu actions, using SVG icons) ──
  const sectionLabel = document.createElement('div');
  sectionLabel.className = 'home-section-label';
  sectionLabel.innerHTML = `
    <span>CLUB MANAGEMENT</span>
    <span class="home-section-hint">구단 운영 및 훈련 메뉴</span>
  `;
  wrapper.appendChild(sectionLabel);

  const bentoGrid = document.createElement('div');
  bentoGrid.className = 'home-bento-grid';

  const menuItems: {
    svg: string;
    label: string;
    desc: string;
    badge?: string;
    screen: 'formation' | 'shop' | 'training' | 'squad' | 'acquisition' | 'home';
    isHistoryModal?: boolean;
    accent?: boolean;
  }[] = [
    {
      svg: HOME_SVGS.match,
      label: '경기 시작',
      desc: '전술 배치 및 AI / 2P 대전',
      badge: team.formation,
      screen: 'formation',
      accent: true,
    },
    {
      svg: HOME_SVGS.training,
      label: '훈련장',
      desc: '3D 콘 드리블 및 능력치 강화',
      badge: '3D DRIBBLE',
      screen: 'training',
      accent: true,
    },
    {
      svg: HOME_SVGS.shop,
      label: '이적시장',
      desc: '스타 선수 영입 및 스카우트',
      badge: `${formatCoins(team.coins)} C`,
      screen: 'shop',
      accent: true,
    },
    {
      svg: HOME_SVGS.squad,
      label: '스쿼드',
      desc: '보유 선수 명단 및 상세 능력치',
      badge: `${team.roster.length}명`,
      screen: 'squad',
      accent: true,
    },
    {
      svg: HOME_SVGS.acquisition,
      label: '획득도 교환',
      desc: '승리 포인트로 레전드 영입',
      badge: `${team.acquisitionPoints} / 10`,
      screen: 'acquisition',
      accent: true,
    },
    {
      svg: HOME_SVGS.history,
      label: '전적 기록',
      desc: '최근 매치 결과 및 득점 기록',
      badge: `${totalMatches}경기`,
      screen: 'home',
      isHistoryModal: true,
      accent: true,
    },
  ];

  for (const item of menuItems) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `home-bento-card ${item.accent ? 'home-bento-accent' : ''}`;
    card.innerHTML = `
      <div class="home-bento-top">
        <span class="home-bento-icon">${item.svg}</span>
        ${item.badge ? `<span class="home-bento-badge num">${item.badge}</span>` : ''}
      </div>
      <div class="home-bento-body">
        <div class="home-bento-title">${item.label}</div>
        <div class="home-bento-desc">${item.desc}</div>
      </div>
    `;

    card.addEventListener('click', () => {
      if (item.isHistoryModal) {
        showMatchHistoryModal();
      } else {
        gameStore.getState().navigate(item.screen);
      }
    });

    bentoGrid.appendChild(card);
  }
  wrapper.appendChild(bentoGrid);

  // ── 4. Acquisition Gauge & In-Game Controls Quick Strip ──
  const footerCard = document.createElement('div');
  footerCard.className = 'home-footer-card';
  footerCard.innerHTML = `
    <div class="home-ap-row">
      <div class="home-ap-header">
        <span class="home-ap-title">${HOME_SVGS.star}<span>레전드 영입 획득도 진행률</span></span>
        <strong class="num">${team.acquisitionPoints} / 10 PT ${team.acquisitionPoints >= 10 ? '(교환 가능!)' : ''}</strong>
      </div>
      <div class="home-ap-track">
        <div class="home-ap-fill" style="width:${apRatio}%;"></div>
      </div>
    </div>
    <div class="home-controls-strip">
      <span class="home-controls-tag">IN-GAME CONTROLS</span>
      <div class="home-controls-keys">
        <span><kbd>WASD</kbd> 이동</span>
        <span><kbd>R</kbd> 패스</span>
        <span><kbd>E</kbd> 슛(차징)</span>
        <span><kbd>Q</kbd> 태클</span>
        <span><kbd>C</kbd> GK다이빙</span>
        <span><kbd>X</kbd> 시점(하늘/3인칭)</span>
        <span><kbd>B</kbd> 선수 교체</span>
        <span><kbd>T</kbd> 전술 전환</span>
      </div>
      <div class="home-controls-mobile">
        모바일/태블릿: 좌측 조이스틱 이동 · 우측 슛(길게 누르기)/패스/태클/GK 버튼 (3인칭 추적 뷰 고정)
      </div>
    </div>
  `;
  wrapper.appendChild(footerCard);

  container.appendChild(wrapper);

  function showMatchHistoryModal() {
    const history = gameStore.getState().matchHistory;
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';

    let contentHtml = '<div class="scroll-list" style="max-height:260px;margin-bottom:var(--space-4);">';
    if (history.length === 0) {
      contentHtml += '<p style="text-align:center;color:var(--color-text-muted);padding:24px 12px;">아직 치른 경기가 없습니다. 첫 경기를 시작해 보세요!</p>';
    } else {
      for (const m of history) {
        const resText = m.result === 'win' ? '승리' : m.result === 'loss' ? '패배' : m.result === 'surrender' ? '기권패' : '무승부';
        const resColor = m.result === 'win' ? 'var(--color-success)' : m.result === 'loss' || m.result === 'surrender' ? 'var(--color-danger)' : 'var(--color-text-muted)';
        contentHtml += `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 4px;border-bottom:1px solid var(--color-border-hairline);font-size:var(--font-size-sm);">
            <span style="color:var(--color-text-muted);">${new Date(m.date).toLocaleDateString()}</span>
            <span class="num" style="font-weight:800;font-size:var(--font-size-base);">${m.userScore} : ${m.aiScore}</span>
            <span style="font-weight:700;color:${resColor};">${resText}</span>
          </div>
        `;
      }
    }
    contentHtml += '</div>';

    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-title">전적 기록 (${team.wins}승 ${team.draws}무 ${team.losses}패)</div>
        ${contentHtml}
        <button class="btn btn-primary btn-block" id="close-history-modal">닫기</button>
      </div>
    `;

    document.body.appendChild(modal);
    modal.querySelector('#close-history-modal')?.addEventListener('click', () => modal.remove());
  }

  async function showLocalDbModal() {
    const status = await gameStore.getState().getStorageStatus();
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';

    const lastSavedText = status.lastSavedAt
      ? new Date(status.lastSavedAt).toLocaleString('ko-KR')
      : '기록 없음';
    const snapshotKb = (status.snapshotBytes / 1024).toFixed(1);
    const idbBadge = status.indexedDbReady
      ? '<span style="color:var(--color-success);font-weight:700;">활성 (IndexedDB)</span>'
      : status.indexedDbSupported
      ? '<span style="color:var(--color-warning);font-weight:700;">대기 중</span>'
      : '<span style="color:var(--color-danger);font-weight:700;">미지원 (L3 폴백)</span>';

    modal.innerHTML = `
      <div class="modal-content" style="max-width:420px;">
        <div class="modal-title">로컬 DB & 캐시 관리</div>
        <div style="font-size:var(--font-size-sm);color:var(--color-text-muted);margin-bottom:var(--space-3);">
          모든 데이터는 이 브라우저의 로컬 저장소에만 보관됩니다.
        </div>
        <div style="background:var(--color-canvas);border:1px solid var(--color-border-hairline);border-radius:var(--radius-small);padding:12px;margin-bottom:var(--space-4);font-size:var(--font-size-sm);display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">앱 버전</span>
            <span class="num" style="font-weight:700;">${APP_META.name} ${APP_META.displayVersion}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">L2 영구 저장소</span>
            <span>${idbBadge}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">L3 고속 스냅샷</span>
            <span class="num">${status.localStorageAvailable ? `${snapshotKb} KB` : '비활성'}</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">L1 메모리 캐시 적중률</span>
            <span class="num">${status.cacheStats.hitRate}% (${status.cacheStats.hits}H / ${status.cacheStats.misses}M)</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">저장된 이력</span>
            <span class="num">경기 ${status.matchCount}건 · 훈련 ${status.trainingCount}건</span>
          </div>
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--color-text-muted);">스키마 / 최근 저장</span>
            <span class="num">v${status.schemaVersion} · ${lastSavedText}</span>
          </div>
        </div>

        <div id="db-modal-feedback" style="display:none;font-size:var(--font-size-sm);padding:8px 10px;border-radius:8px;margin-bottom:var(--space-3);"></div>

        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:var(--space-4);">
          <button class="btn btn-accent btn-block" id="btn-db-export">백업 파일 내보내기 (.json)</button>
          <button class="btn btn-secondary btn-block" id="btn-db-import">백업 파일 불러오기 (.json)</button>
          <input type="file" id="input-db-import" accept="application/json,.json" style="display:none;" />
          <button class="btn btn-danger btn-block" id="btn-db-reset">로컬 DB 초기화</button>
        </div>

        <button class="btn btn-primary btn-block" id="close-db-modal">닫기</button>
      </div>
    `;

    document.body.appendChild(modal);

    const feedbackEl = modal.querySelector('#db-modal-feedback') as HTMLDivElement;
    const showFeedback = (msg: string, isError = false) => {
      feedbackEl.style.display = 'block';
      feedbackEl.style.background = isError ? 'rgba(168,68,68,0.12)' : 'rgba(63,114,82,0.12)';
      feedbackEl.style.color = isError ? 'var(--color-danger)' : 'var(--color-success)';
      feedbackEl.textContent = msg;
    };

    modal.querySelector('#btn-db-export')?.addEventListener('click', () => {
      const json = gameStore.getState().exportSaveData();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `${APP_META.slug}-backup-${stamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showFeedback('로컬 DB 백업 파일이 다운로드되었습니다.');
    });

    const fileInput = modal.querySelector('#input-db-import') as HTMLInputElement;
    modal.querySelector('#btn-db-import')?.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = gameStore.getState().importSaveData(text);
        if (!res.ok) {
          showFeedback(res.error || '복원에 실패했습니다.', true);
          return;
        }
        modal.remove();
        renderHomeScreen(container);
      } catch {
        showFeedback('파일을 읽는 중 오류가 발생했습니다.', true);
      }
    });

    modal.querySelector('#btn-db-reset')?.addEventListener('click', async () => {
      const confirmed = window.confirm(
        '로컬 데이터베이스(선수, 코인, 경기/훈련 기록)를 모두 초기화하시겠습니까? 이 작업은 되돌릴 수 없습니다.'
      );
      if (!confirmed) return;
      await gameStore.getState().resetSaveData();
      modal.remove();
      renderHomeScreen(container);
    });

    modal.querySelector('#close-db-modal')?.addEventListener('click', () => modal.remove());
  }

  function showSettingsModal() {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    document.body.appendChild(modal);

    const timeOptions: {
      value: StadiumTimeOfDay;
      label: string;
      sub: string;
      icon: string;
      swatch: string;
    }[] = [
      {
        value: 'day',
        label: '낮',
        sub: '따뜻한 오후 햇살과 자연스러운 잔디',
        icon: HOME_SVGS.sunDay,
        swatch: 'linear-gradient(135deg, #6EA7D8 0%, #3E8B47 100%)',
      },
      {
        value: 'noon',
        label: '정오',
        sub: '화창하고 선명한 한낮의 직사광선 스타디움',
        icon: HOME_SVGS.sunNoon,
        swatch: 'linear-gradient(135deg, #8ED0FF 0%, #4BA856 100%)',
      },
      {
        value: 'night',
        label: '밤',
        sub: '대형 조명탑과 야경이 빛나는 나이트 매치',
        icon: HOME_SVGS.moonNight,
        swatch: 'linear-gradient(135deg, #131B2A 0%, #244E34 65%, #D4AF37 100%)',
      },
    ];

    function renderSettingsContent() {
      const currentTime = gameStore.getState().stadiumTime;
      const cardsHtml = timeOptions
        .map((opt) => {
          const isActive = opt.value === currentTime;
          return `
            <button type="button" class="settings-time-option ${isActive ? 'active' : ''}" data-time="${opt.value}">
              <span class="settings-time-swatch" style="background:${opt.swatch};">
                ${opt.icon}
              </span>
              <span class="settings-time-text">
                <strong>${opt.label}</strong>
                <small>${opt.sub}</small>
              </span>
              <span class="settings-time-check">${isActive ? '선택됨' : ''}</span>
            </button>
          `;
        })
        .join('');

      const currentState = gameStore.getState();
      const adminUnlocked = isJumbotronAdminUnlocked();
      const jumboTextLabel = currentState.jumbotronText
        ? `"${currentState.jumbotronText}"`
        : '기본 문구';
      const jumboImgCount = currentState.jumbotronImages?.length
        ? currentState.jumbotronImages.length
        : currentState.jumbotronImageDataUrl
          ? 1
          : 0;
      const jumboImgLabel =
        jumboImgCount === 0
          ? '이미지 없음'
          : jumboImgCount === 1
            ? '이미지 1장 (색상 최적화)'
            : `이미지 ${jumboImgCount}장 (순서대로 재생 · 색상 최적화)`;

      const jumbotronSectionHtml = adminUnlocked
        ? `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:12px;border:1px solid rgba(184,155,104,0.45);background:var(--color-surface);">
            <div style="font-size:12px;line-height:1.45;min-width:0;">
              <div style="font-weight:700;color:var(--color-text-primary);word-break:break-word;">${jumboTextLabel}</div>
              <div style="color:var(--color-text-muted);">${jumboImgLabel}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button type="button" class="btn btn-secondary" id="open-jumbotron-editor" style="padding:8px 12px;font-size:12px;">
                전광판 편집
              </button>
              <button type="button" class="btn btn-secondary" id="settings-admin-lock" style="padding:8px 10px;font-size:12px;">
                잠금
              </button>
            </div>
          </div>
        `
        : `
          <div style="padding:12px 14px;border-radius:12px;border:1px solid var(--color-border-hairline);background:var(--color-surface);">
            <div style="font-size:12px;color:var(--color-text-muted);margin-bottom:8px;">
              전광판 기능은 관리자 비밀번호 인증 후 접근할 수 있습니다.
            </div>
            <div style="display:flex;gap:8px;">
              <input
                type="password"
                inputmode="numeric"
                id="settings-admin-pin"
                class="modal-text-input"
                maxlength="12"
                placeholder="관리자 비밀번호 입력"
                autocomplete="off"
              />
              <button type="button" class="btn btn-primary" id="settings-admin-verify" style="flex-shrink:0;padding:8px 14px;font-size:12px;">
                인증
              </button>
            </div>
          </div>
        `;

      modal.innerHTML = `
        <div class="modal-content" style="max-width:440px;">
          <div class="modal-title" style="display:flex;align-items:center;justify-content:center;gap:8px;">
            ${HOME_SVGS.settings}
            <span>게임 환경 설정</span>
          </div>
          <div style="font-size:12px;font-weight:700;color:var(--color-text-muted);margin-bottom:10px;letter-spacing:0.04em;">
            경기장 시간대 (조명 및 분위기)
          </div>
          <div class="settings-time-list">
            ${cardsHtml}
          </div>
          <div style="font-size:12px;font-weight:700;color:var(--color-text-muted);margin:16px 0 8px;letter-spacing:0.04em;">
            경기장 전광판 (관리자 전용)
          </div>
          ${jumbotronSectionHtml}
          <button type="button" class="btn btn-primary btn-block" id="close-settings-modal" style="margin-top:var(--space-4);">
            닫기
          </button>
        </div>
      `;

      const tryVerifyAdmin = () => {
        const pinInput = modal.querySelector('#settings-admin-pin') as HTMLInputElement | null;
        if (!pinInput) return;
        if (verifyJumbotronAdminPassword(pinInput.value)) {
          showToast('관리자 인증 완료! 전광판 편집이 활성화되었습니다.', 'success');
          renderSettingsContent();
        } else {
          showToast('관리자 비밀번호가 올바르지 않습니다.', 'danger');
          pinInput.value = '';
          pinInput.focus();
        }
      };

      modal.querySelector('#settings-admin-verify')?.addEventListener('click', tryVerifyAdmin);
      modal.querySelector('#settings-admin-pin')?.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          e.preventDefault();
          tryVerifyAdmin();
        }
      });

      modal.querySelector('#open-jumbotron-editor')?.addEventListener('click', () => {
        openJumbotronEditorModal(() => renderSettingsContent());
      });

      modal.querySelector('#settings-admin-lock')?.addEventListener('click', () => {
        lockJumbotronAdmin();
        showToast('전광판 관리자 모드가 잠금 처리되었습니다.');
        renderSettingsContent();
      });

      modal.querySelectorAll('.settings-time-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = (btn as HTMLElement).dataset.time as StadiumTimeOfDay;
          if (!val) return;
          gameStore.getState().setStadiumTime(val);
          const label = timeOptions.find((o) => o.value === val)?.label || val;
          showToast(`경기장 시간대가 [${label}]으로 설정되었습니다.`, 'success');
          renderSettingsContent();
        });
      });

      modal.querySelector('#close-settings-modal')?.addEventListener('click', () => modal.remove());
    }

    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.remove();
    });

    renderSettingsContent();
  }
}
