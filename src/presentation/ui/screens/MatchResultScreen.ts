import { gameStore } from '../../../infrastructure/stores/gameStore';
import type { MatchRecord } from '../../../shared/types/index';
import { formatCoins, UI_SVGS } from '../components';

export function renderMatchResultScreen(container: HTMLElement, record?: MatchRecord): void {
  // If not passed directly, grab latest from match history
  const match = record || gameStore.getState().matchHistory[0];

  if (!match) {
    container.innerHTML = `
      <div class="card result-card result-empty-card">
        <p style="font-size:var(--font-size-base);color:var(--color-text-muted);">경기 기록을 찾을 수 없습니다.</p>
        <button class="btn btn-primary result-home-btn" id="btn-back-home" style="margin-top:20px;">홈으로</button>
      </div>
    `;
    container.querySelector('#btn-back-home')?.addEventListener('click', () => {
      gameStore.getState().navigate('home');
    });
    return;
  }

  let title = '경기 종료';
  let titleColor = 'var(--color-text-primary)';
  let coinReward = 0;
  let pointReward = 0;

  if (match.result === 'win') {
    title = '승리!';
    titleColor = 'var(--color-success)';
    coinReward = 200;
    pointReward = 1;
  } else if (match.result === 'loss') {
    title = '패배';
    titleColor = 'var(--color-danger)';
  } else if (match.result === 'surrender') {
    title = '게임에 패배 (기권)';
    titleColor = 'var(--color-danger)';
  } else {
    title = '무승부';
    titleColor = 'var(--color-warning)';
    coinReward = 50;
  }

  container.innerHTML = `
    <div class="card result-card">
      <div class="result-workspace">
        <div class="result-summary-pane">
          <div class="result-eyebrow">FULL TIME · MATCH SUMMARY</div>
          <h2 class="result-title" style="color:${titleColor};">${title}</h2>

          <div class="result-scoreboard">
            <span class="result-team-tag">MY TEAM</span>
            <span class="result-score-value num">${match.userScore} : ${match.aiScore}</span>
            <span class="result-team-tag">OPPONENT</span>
          </div>

          <div class="result-rewards-grid">
            <div class="result-reward-tile">
              <div class="result-reward-label">획득 코인</div>
              <div class="result-reward-val num">${UI_SVGS.coin}<span>+${formatCoins(coinReward)}</span></div>
            </div>
            <div class="result-reward-tile">
              <div class="result-reward-label">선수 획득도</div>
              <div class="result-reward-val num" style="color:var(--color-accent);">${UI_SVGS.star}<span>+${pointReward}</span></div>
            </div>
          </div>

          <button class="btn btn-primary btn-block result-home-btn" id="btn-return-home">
            메인 홈 화면으로 돌아가기
          </button>
        </div>

        <div class="result-timeline-pane">
          <div class="result-timeline-header">
            <span>경기 이벤트 타임라인</span>
            <span class="result-timeline-count num">${match.events.length}건</span>
          </div>
          <div class="scroll-list result-timeline-list">
            ${
              match.events.length === 0
                ? '<p class="result-timeline-empty">특이 이벤트 없음</p>'
                : match.events
                    .map(
                      (e) => `
                      <div class="result-timeline-row">
                        <span class="result-timeline-min num">${e.minute}'</span>
                        <span class="result-timeline-desc">${e.description}</span>
                      </div>
                    `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#btn-return-home')?.addEventListener('click', () => {
    gameStore.getState().navigate('home');
  });
}
