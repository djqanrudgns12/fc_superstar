import { APP_META } from '../../shared/config/appMeta';
import { gameStore } from '../../infrastructure/stores/gameStore';
import type { MatchRecord, MatchResult, TacticalMentality } from '../../shared/types/index';
import { createModal, UI_SVGS, showToast } from './components';
import { openJumbotronEditorModal, isJumbotronAdminUnlocked } from './JumbotronModal';

export interface SubStarterItem {
  actorId: string;
  name: string;
  position: string;
  grade: number;
  jerseyNumber: number;
  yellowCards: number;
  isSentOff: boolean;
}

export interface SubBenchItem {
  id: string;
  name: string;
  position: string;
  grade: number;
  overall: number;
}

export interface SubstitutionStatePayload {
  starters: SubStarterItem[];
  bench: SubBenchItem[];
  subsRemaining: number;
  userTactic: TacticalMentality;
}

export class InGameHUD {
  private container: HTMLElement;
  private scoreEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private playerInfoEl!: HTMLElement;
  private subBtnEl: HTMLElement | null = null;
  private tacticBtnEl: HTMLElement | null = null;
  private jumboBtnEl: HTMLElement | null = null;
  private touchPadBtnEl: HTMLElement | null = null;
  private surrenderModalEl: HTMLElement | null = null;
  private pauseModalEl: HTMLElement | null = null;
  private subModalEl: HTMLElement | null = null;
  private jumboModalEl: HTMLElement | null = null;
  private keyListenerBound = false;

  private onPauseCallback?: () => void;
  private onResumeCallback?: () => void;
  private onSurrenderCallback?: () => void;
  private onQuitCallback?: () => void;
  private onGetSubStateCallback?: () => SubstitutionStatePayload | null;
  private onSubstituteCallback?: (outActorId: string, inPlayerId: string) => boolean;
  private onCycleTacticCallback?: () => TacticalMentality;
  private onToggleTouchControlsCallback?: () => boolean;

  constructor(containerId = 'game-hud') {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Container #${containerId} not found`);
    this.container = el;
  }

  public init(callbacks: {
    onPause: () => void;
    onResume: () => void;
    onSurrender: () => void;
    onQuit: () => void;
    onGetSubState?: () => SubstitutionStatePayload | null;
    onSubstitute?: (outActorId: string, inPlayerId: string) => boolean;
    onCycleTactic?: () => TacticalMentality;
    onToggleTouchControls?: () => boolean;
  }) {
    this.onPauseCallback = callbacks.onPause;
    this.onResumeCallback = callbacks.onResume;
    this.onSurrenderCallback = callbacks.onSurrender;
    this.onQuitCallback = callbacks.onQuit;
    this.onGetSubStateCallback = callbacks.onGetSubState;
    this.onSubstituteCallback = callbacks.onSubstitute;
    this.onCycleTacticCallback = callbacks.onCycleTactic;
    this.onToggleTouchControlsCallback = callbacks.onToggleTouchControls;

    this.container.innerHTML = `
      <div class="hud-top-bar">
        <div class="hud-brand-badge" aria-label="${APP_META.name} ${APP_META.displayVersion}">
          <img class="hud-brand-icon" src="${APP_META.iconUrl}" alt="" width="18" height="18" decoding="async" />
          <span class="hud-brand-name">${APP_META.name}</span>
          <span class="hud-brand-ver num">${APP_META.displayVersion}</span>
        </div>
        <span class="hud-team-name">${gameStore.getState().team.name}</span>
        <span class="hud-score num" id="hud-score">0 : 0</span>
        <span class="hud-team-name">AI FC</span>
        <span class="hud-timer num" id="hud-timer">00:00 [1H]</span>
        <div class="hud-actions-group">
          <button type="button" class="hud-action-btn" id="btn-touchpad" title="터치 게임패드 켜기/끄기">패드</button>
          <button type="button" class="hud-action-btn" id="btn-tactic">전술: 균형</button>
          <button type="button" class="hud-action-btn" id="btn-jumbotron">전광판</button>
          <button type="button" class="hud-action-btn" id="btn-sub">교체 (5)</button>
          <button type="button" class="hud-pause-btn" id="btn-pause" style="display:inline-flex;align-items:center;gap:6px;">${UI_SVGS.pause}<span>일시정지</span></button>
        </div>
      </div>

      <div class="hud-bottom-bar">
        <div class="hud-player-info" id="hud-player">
          선수: -
        </div>
        <div class="hud-controls" id="hud-controls-text">
          <span style="color:#B89B68;font-weight:700;">[조작 가이드]</span> W,A,S,D: 이동 | R: 패스 | E: 슛(차징) | Q: 태클 | C: GK다이빙 | X: 시점전환 | B: 교체 | T: 전술 | 5점 선취 승리
        </div>
      </div>
    `;

    // Keep Match HUD hidden until an actual match starts (never show in Training Ground!)
    this.container.style.display = 'none';

    this.scoreEl = this.container.querySelector('#hud-score')!;
    this.timerEl = this.container.querySelector('#hud-timer')!;
    this.playerInfoEl = this.container.querySelector('#hud-player')!;
    this.subBtnEl = this.container.querySelector('#btn-sub');
    this.tacticBtnEl = this.container.querySelector('#btn-tactic');
    this.jumboBtnEl = this.container.querySelector('#btn-jumbotron');
    this.touchPadBtnEl = this.container.querySelector('#btn-touchpad');
    this.syncJumbotronAdminButton();

    this.container.querySelector('#btn-pause')?.addEventListener('click', () => {
      this.showPauseModal();
    });

    this.subBtnEl?.addEventListener('click', () => {
      this.showSubstitutionModal();
    });

    this.tacticBtnEl?.addEventListener('click', () => {
      if (this.onCycleTacticCallback) {
        const next = this.onCycleTacticCallback();
        this.updateTacticButton(next);
      }
    });

    this.touchPadBtnEl?.addEventListener('click', () => {
      if (this.onToggleTouchControlsCallback) {
        const visible = this.onToggleTouchControlsCallback();
        this.syncTouchPadButton(visible);
      }
    });

    window.addEventListener('app:touch-visibility-changed', ((e: CustomEvent<{ visible?: boolean }>) => {
      this.syncTouchPadButton(Boolean(e.detail?.visible));
    }) as EventListener);

    this.jumboBtnEl?.addEventListener('click', () => {
      this.showJumbotronModal();
    });

    this.setupEventListeners();
  }

  private syncTouchPadButton(visible: boolean) {
    if (!this.touchPadBtnEl) return;
    this.touchPadBtnEl.classList.toggle('pad-on', visible);
    this.touchPadBtnEl.textContent = visible ? '패드 ON' : '패드';
  }

  private syncJumbotronAdminButton() {
    if (this.jumboBtnEl) {
      this.jumboBtnEl.style.display = isJumbotronAdminUnlocked() ? '' : 'none';
    }
  }

  public show() {
    this.container.style.display = 'block';
  }

  public hide() {
    this.container.style.display = 'none';
    if (this.surrenderModalEl) {
      this.surrenderModalEl.remove();
      this.surrenderModalEl = null;
    }
    if (this.pauseModalEl) {
      this.pauseModalEl.remove();
      this.pauseModalEl = null;
    }
    if (this.subModalEl) {
      this.subModalEl.remove();
      this.subModalEl = null;
    }
    if (this.jumboModalEl) {
      this.jumboModalEl.remove();
      this.jumboModalEl = null;
    }
  }

  private updateTacticButton(tactic: TacticalMentality) {
    if (!this.tacticBtnEl) return;
    const labels: Record<TacticalMentality, string> = {
      balanced: '전술: 균형',
      attack: '전술: 공격',
      defense: '전술: 수비',
    };
    this.tacticBtnEl.textContent = labels[tactic] || '전술: 균형';
    this.tacticBtnEl.classList.toggle('tactic-attack', tactic === 'attack');
    this.tacticBtnEl.classList.toggle('tactic-defense', tactic === 'defense');
  }

  private setupEventListeners() {
    window.addEventListener('app:start-match', ((e: CustomEvent) => {
      const isPvP = e.detail?.isPvP ?? false;
      this.show();
      this.setMode(isPvP);
      this.syncJumbotronAdminButton();
    }) as EventListener);

    window.addEventListener('app:jumbotron-admin-changed', (() => {
      this.syncJumbotronAdminButton();
    }) as EventListener);

    window.addEventListener('app:start-training', (() => {
      this.hide();
    }) as EventListener);

    window.addEventListener('game:score-update', ((e: CustomEvent) => {
      const { userScore, aiScore } = e.detail;
      this.updateScore(userScore, aiScore);
    }) as EventListener);

    window.addEventListener('game:time-update', ((e: CustomEvent) => {
      const { minutes, seconds, half } = e.detail;
      this.updateTimer(minutes, seconds, half);
    }) as EventListener);

    window.addEventListener('game:player-switch', ((e: CustomEvent) => {
      const { name, grade, position, playerNum, jerseyNumber } = e.detail;
      this.updatePlayerInfo(name, grade, position, playerNum, jerseyNumber);
    }) as EventListener);

    window.addEventListener('game:squad-status', ((e: CustomEvent) => {
      const { subsRemaining, hasCardAlert } = e.detail || {};
      if (this.subBtnEl && typeof subsRemaining === 'number') {
        this.subBtnEl.textContent = `교체 (${subsRemaining})`;
        this.subBtnEl.classList.toggle('alert', Boolean(hasCardAlert));
      }
    }) as EventListener);

    window.addEventListener('game:tactic-update', ((e: CustomEvent) => {
      if (e.detail?.tactic) {
        this.updateTacticButton(e.detail.tactic);
      }
    }) as EventListener);

    window.addEventListener('game:surrender-prompt', (() => {
      this.showSurrenderModal();
    }) as EventListener);

    window.addEventListener('game:match-end', ((e: CustomEvent) => {
      const { userScore, aiScore, result, events } = e.detail;
      this.handleMatchEnd(userScore, aiScore, result, events);
    }) as EventListener);

    if (!this.keyListenerBound) {
      this.keyListenerBound = true;
      window.addEventListener('keydown', (e: KeyboardEvent) => {
        if (this.container.style.display !== 'block') return;
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
        if (this.pauseModalEl || this.subModalEl || this.jumboModalEl || this.surrenderModalEl) return;

        if (e.code === 'KeyB') {
          e.preventDefault();
          this.showSubstitutionModal();
        } else if (e.code === 'KeyT') {
          e.preventDefault();
          if (this.onCycleTacticCallback) {
            const next = this.onCycleTacticCallback();
            this.updateTacticButton(next);
          }
        }
      });
    }
  }

  public showJumbotronModal() {
    if (this.jumboModalEl) return;
    if (!isJumbotronAdminUnlocked()) {
      showToast('설정창에서 관리자 비밀번호 인증 후 전광판을 편집할 수 있습니다.', 'warning');
      return;
    }
    if (this.onPauseCallback) this.onPauseCallback();
    const modal = openJumbotronEditorModal(() => {
      this.jumboModalEl = null;
      if (!this.pauseModalEl && !this.subModalEl && this.onResumeCallback) {
        this.onResumeCallback();
      }
    });
    if (modal) {
      this.jumboModalEl = modal;
    }
  }

  public showSubstitutionModal() {
    if (this.subModalEl || !this.onGetSubStateCallback) return;
    const state = this.onGetSubStateCallback();
    if (!state) return;

    if (this.onPauseCallback) this.onPauseCallback();

    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    document.body.appendChild(modal);
    this.subModalEl = modal;

    // Pre-select any player carrying a red or yellow card first
    const flaggedStarter =
      state.starters.find((s) => s.isSentOff) ||
      state.starters.find((s) => s.yellowCards > 0) ||
      state.starters[0];

    let selectedOutId: string | null = flaggedStarter?.actorId ?? null;
    let selectedInId: string | null = state.bench[0]?.id ?? null;

    const closeSubModal = () => {
      modal.remove();
      this.subModalEl = null;
      if (!this.pauseModalEl && !this.jumboModalEl && this.onResumeCallback) {
        this.onResumeCallback();
      }
    };

    const renderSubContent = () => {
      const latest = this.onGetSubStateCallback?.() || state;
      const canSub = Boolean(latest.subsRemaining > 0 && selectedOutId && selectedInId);

      const startersHtml = latest.starters
        .map((s) => {
          const isSel = s.actorId === selectedOutId;
          const cardPill = s.isSentOff
            ? `<span class="sub-card-pill red">퇴장</span>`
            : s.yellowCards > 0
              ? `<span class="sub-card-pill yellow">경고</span>`
              : '';
          return `
            <button type="button" class="sub-list-item ${isSel ? 'selected' : ''}" data-out-id="${s.actorId}">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="sub-pos-tag">${s.position}</span>
                <strong>#${s.jerseyNumber} ${s.name}</strong>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                ${cardPill}
                <span style="font-size:11px;color:var(--color-text-muted);">★${s.grade}</span>
              </div>
            </button>
          `;
        })
        .join('');

      const benchHtml =
        latest.bench.length > 0
          ? latest.bench
              .map((b) => {
                const isSel = b.id === selectedInId;
                return `
                  <button type="button" class="sub-list-item ${isSel ? 'selected' : ''}" data-in-id="${b.id}">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="sub-pos-tag">${b.position}</span>
                      <strong>${b.name}</strong>
                    </div>
                    <span style="font-size:11px;color:var(--color-text-muted);">OVR ${b.overall} · ★${b.grade}</span>
                  </button>
                `;
              })
              .join('')
          : `<div style="padding:16px;font-size:12px;color:var(--color-text-muted);text-align:center;">대기 중인 교체 선수가 없습니다.</div>`;

      modal.innerHTML = `
        <div class="modal-content" style="max-width:620px;">
          <div class="modal-title">선수 교체 (남은 교체 횟수: ${latest.subsRemaining}회)</div>
          <div style="font-size:12px;color:var(--color-text-muted);text-align:center;margin-bottom:12px;">
            경고 또는 퇴장 조치된 선수나 체력이 필요한 선수를 선택해 교체하세요.
          </div>

          <div class="sub-modal-grid">
            <div>
              <div class="sub-col-title">출전 선수 (OUT)</div>
              <div class="sub-col-list">${startersHtml}</div>
            </div>
            <div>
              <div class="sub-col-title">교체 대기 명단 (IN)</div>
              <div class="sub-col-list">${benchHtml}</div>
            </div>
          </div>

          <div class="modal-actions" style="margin-top:16px;">
            <button type="button" class="btn btn-primary" id="btn-confirm-sub" ${canSub ? '' : 'disabled'}>
              선수 교체 실행
            </button>
            <button type="button" class="btn btn-secondary" id="btn-close-sub">닫기</button>
          </div>
        </div>
      `;

      modal.querySelectorAll('[data-out-id]').forEach((el) => {
        el.addEventListener('click', () => {
          selectedOutId = (el as HTMLElement).dataset.outId || null;
          renderSubContent();
        });
      });

      modal.querySelectorAll('[data-in-id]').forEach((el) => {
        el.addEventListener('click', () => {
          selectedInId = (el as HTMLElement).dataset.inId || null;
          renderSubContent();
        });
      });

      modal.querySelector('#btn-confirm-sub')?.addEventListener('click', () => {
        if (!selectedOutId || !selectedInId || !this.onSubstituteCallback) return;
        const ok = this.onSubstituteCallback(selectedOutId, selectedInId);
        if (ok) {
          showToast('선수 교체가 완료되었습니다.', 'success');
          closeSubModal();
        } else {
          showToast('선수를 교체할 수 없습니다.', 'warning');
        }
      });

      modal.querySelector('#btn-close-sub')?.addEventListener('click', closeSubModal);
    };

    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeSubModal();
    });

    renderSubContent();
  }

  public updateScore(userScore: number, aiScore: number) {
    if (this.scoreEl) {
      this.scoreEl.textContent = `${userScore} : ${aiScore}`;
    }
  }

  public updateTimer(minutes: number, seconds: number, half: number) {
    if (this.timerEl) {
      const mStr = String(minutes).padStart(2, '0');
      const sStr = String(seconds).padStart(2, '0');
      this.timerEl.textContent = `${mStr}:${sStr} [${half}H]`;
    }
  }

  public setMode(isPvP: boolean) {
    const topBar = this.container.querySelector('.hud-top-bar');
    const controlsEl = this.container.querySelector('.hud-controls');
    if (topBar) {
      const names = topBar.querySelectorAll('.hud-team-name');
      if (names.length >= 2) {
        if (isPvP) {
          names[0].textContent = `1P: ${gameStore.getState().team.name}`;
          names[1].textContent = `2P: AI FC`;
        } else {
          names[0].textContent = gameStore.getState().team.name;
          names[1].textContent = 'AI FC';
        }
      }
    }

    if (controlsEl) {
      if (isPvP) {
        controlsEl.innerHTML = `
          <div style="color:#B89B68;font-weight:700;">[1P] WASD: 이동 | R: 패스 | E: 슛(차징) | Q: 태클 | C: GK다이빙 | X: 시점전환</div>
          <div style="color:#FF6B6B;font-weight:700;">[2P] 방향키: 이동 | 1: 패스 | 2: 슛(차징) | 3: 크로스 | 4: 스루패스 | 5: 태클 | Enter: 전환</div>
        `;
      } else {
        controlsEl.innerHTML = `
          <span style="color:#B89B68;font-weight:700;">[조작 가이드]</span> W,A,S,D: 이동 | R: 패스 | E: 슛(차징) | Q: 태클 | C: GK다이빙 | X: 시점전환 | B: 교체 | T: 전술 | 5점 선취 승리
        `;
      }
    }
  }

  public updatePlayerInfo(
    name: string,
    grade: number,
    position: string,
    playerNum?: number,
    jerseyNumber?: number
  ) {
    if (this.playerInfoEl) {
      const pTag = playerNum === 2
        ? '<span style="color:#FF6B6B;font-weight:700;">[2P]</span>'
        : '<span style="color:#B89B68;font-weight:700;">[1P]</span>';
      const numBadge = jerseyNumber !== undefined
        ? `<span style="color:#FFD54F;font-weight:800;">#${jerseyNumber}</span> `
        : '';
      this.playerInfoEl.innerHTML = `
        ${pTag} <span style="color:var(--color-accent);font-weight:700;">★${grade}</span>
        ${numBadge}<strong>${name}</strong> [${position}]
      `;
    }
  }

  public showSurrenderModal() {
    if (this.surrenderModalEl) return;

    this.surrenderModalEl = createModal(
      '항복하시겠습니까?',
      '현재 5점 차 이상 크게 열세입니다.\n항복 시 즉시 게임에서 패배하며 메인 홈으로 이동합니다.',
      [
        {
          text: '아니오 (계속 경기)',
          className: 'btn-secondary',
          onClick: () => {
            this.surrenderModalEl = null;
          },
        },
        {
          text: '예 (항복하기)',
          className: 'btn-danger',
          onClick: () => {
            this.surrenderModalEl = null;
            if (this.onSurrenderCallback) this.onSurrenderCallback();
          },
        },
      ]
    );

    document.body.appendChild(this.surrenderModalEl);
  }

  public showPauseModal() {
    if (this.pauseModalEl) return;
    if (this.onPauseCallback) this.onPauseCallback();

    this.pauseModalEl = createModal(
      '경기 일시정지',
      `${APP_META.name} ${APP_META.displayVersion} — 경기를 계속 진행하거나 포기하고 나갈 수 있습니다.`,
      [
        {
          text: '경기 계속하기',
          className: 'btn-primary',
          onClick: () => {
            this.pauseModalEl = null;
            if (this.onResumeCallback) this.onResumeCallback();
          },
        },
        {
          text: '경기 나가기',
          className: 'btn-secondary',
          onClick: () => {
            this.pauseModalEl = null;
            if (this.onQuitCallback) this.onQuitCallback();
          },
        },
      ]
    );

    document.body.appendChild(this.pauseModalEl);
  }

  private handleMatchEnd(userScore: number, aiScore: number, result: MatchResult, events: any[]) {
    const record: MatchRecord = {
      id: `match_${Date.now()}`,
      date: new Date().toISOString(),
      userScore,
      aiScore,
      result,
      aiDifficulty: 'normal',
      duration: 180,
      events,
    };

    gameStore.getState().recordMatch(record);
    gameStore.getState().applyMatchRewards(result);

    this.hide();
    window.dispatchEvent(new CustomEvent('app:exit-gameplay'));

    const gameContainer = document.getElementById('game-container');
    const menuUI = document.getElementById('menu-ui');
    if (gameContainer) gameContainer.style.display = 'none';
    if (menuUI) menuUI.style.display = 'flex';

    gameStore.getState().navigate('matchResult');
  }

  public destroy() {
    this.container.innerHTML = '';
    if (this.surrenderModalEl) this.surrenderModalEl.remove();
    if (this.pauseModalEl) this.pauseModalEl.remove();
  }
}
