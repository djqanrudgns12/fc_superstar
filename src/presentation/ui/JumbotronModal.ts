import { APP_META } from '../../shared/config/appMeta';
import { gameStore } from '../../infrastructure/stores/gameStore';
import {
  buildJumbotronShareUrl,
  exportJumbotronJson,
  getSyncCredentials,
  parseJumbotronJson,
  publishJumbotronToCloud,
  saveSyncCredentials,
  syncJumbotronFromRemote,
} from '../../infrastructure/storage/jumbotronSync';
import { showToast } from './components';
import {
  MAX_JUMBOTRON_IMAGES,
  optimizeJumbotronImageFile,
  optimizeJumbotronImageUrl,
} from './jumbotronImageOptimizer';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const JUMBOTRON_ADMIN_PASSWORD = '1203';
let jumbotronAdminUnlocked = false;

export function isJumbotronAdminUnlocked(): boolean {
  return jumbotronAdminUnlocked;
}

export function verifyJumbotronAdminPassword(input: string): boolean {
  if (input.trim() === JUMBOTRON_ADMIN_PASSWORD) {
    jumbotronAdminUnlocked = true;
    window.dispatchEvent(new CustomEvent('app:jumbotron-admin-changed', { detail: { unlocked: true } }));
    return true;
  }
  return false;
}

export function lockJumbotronAdmin(): void {
  jumbotronAdminUnlocked = false;
  window.dispatchEvent(new CustomEvent('app:jumbotron-admin-changed', { detail: { unlocked: false } }));
}

/**
 * Opens an editor modal where the admin can customize stadium Jumbotron text and upload
 * multiple images (auto color-optimized for electric stadium LED, played in exact order),
 * and sync the setup across different computers. Requires Settings admin verification.
 */
export function openJumbotronEditorModal(onClose?: () => void): HTMLElement | null {
  if (!jumbotronAdminUnlocked) {
    showToast('설정창에서 관리자 비밀번호를 인증해야 전광판에 접근할 수 있습니다.', 'warning');
    if (onClose) onClose();
    return null;
  }

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  document.body.appendChild(modal);

  const initialState = gameStore.getState();
  const initialCreds = getSyncCredentials();
  let draftText = initialState.jumbotronText || '';
  let draftImages: string[] =
    initialState.jumbotronImages && initialState.jumbotronImages.length > 0
      ? [...initialState.jumbotronImages]
      : initialState.jumbotronImageDataUrl
        ? [initialState.jumbotronImageDataUrl]
        : [];
  let activePreviewIndex = 0;
  let draftUrlInput = '';
  let draftCloudUrl = initialCreds.cloudUrl;
  let draftGithubToken = initialCreds.githubToken;
  let syncPanelOpen = Boolean(draftCloudUrl || draftGithubToken);
  let clearedByUser = false;

  const updatePreviewSlideDom = () => {
    if (draftImages.length === 0) return;
    activePreviewIndex = activePreviewIndex % draftImages.length;
    const imgEl = modal.querySelector('.jumbotron-preview-media img') as HTMLImageElement | null;
    if (imgEl) {
      imgEl.src = draftImages[activePreviewIndex];
    }
    const badgeEl = modal.querySelector('.jumbotron-slide-badge') as HTMLElement | null;
    if (badgeEl) {
      badgeEl.textContent = `${activePreviewIndex + 1} / ${draftImages.length}`;
    }
    modal.querySelectorAll('.jumbotron-queue-item').forEach((item, idx) => {
      item.classList.toggle('active', idx === activePreviewIndex);
    });
  };

  const slideIntervalId = window.setInterval(() => {
    if (!modal.isConnected) return;
    if (draftImages.length <= 1) return;
    activePreviewIndex = (activePreviewIndex + 1) % draftImages.length;
    updatePreviewSlideDom();
  }, 3500);

  const closeModal = () => {
    window.clearInterval(slideIntervalId);
    modal.remove();
    if (onClose) onClose();
  };

  const getSyncStatusText = (): string => {
    if (draftCloudUrl.trim()) return '클라우드 JSON URL 실시간 연동 활성화';
    if (draftGithubToken.trim()) return 'GitHub 자동 게시 연동 활성화 (저장 시 전 PC 자동 반영)';
    return '로컬 저장 모드 (아래 토큰 입력 또는 연동 링크로 다른 PC 동기화)';
  };

  const renderContent = () => {
    if (draftImages.length === 0) {
      activePreviewIndex = 0;
    } else if (activePreviewIndex >= draftImages.length) {
      activePreviewIndex = draftImages.length - 1;
    }

    const previewHeadline = escapeHtml(draftText.trim() || APP_META.arenaName.toUpperCase());
    const hasImgs = draftImages.length > 0;
    const activeSrc = hasImgs ? draftImages[activePreviewIndex] : '';

    const queueHtml = hasImgs
      ? `
        <div class="jumbotron-queue">
          ${draftImages
            .map(
              (src, idx) => `
              <div class="jumbotron-queue-item ${idx === activePreviewIndex ? 'active' : ''}" data-idx="${idx}">
                <span class="jumbotron-queue-num num">${idx + 1}</span>
                <img class="jumbotron-queue-thumb" src="${escapeHtml(src)}" alt="전광판 이미지 ${idx + 1}" />
                <div class="jumbotron-queue-actions">
                  <button type="button" class="jumbo-move-left" data-idx="${idx}" title="앞으로 이동" ${idx === 0 ? 'disabled' : ''}>&lt;</button>
                  <button type="button" class="jumbo-move-right" data-idx="${idx}" title="뒤로 이동" ${idx === draftImages.length - 1 ? 'disabled' : ''}>&gt;</button>
                  <button type="button" class="jumbo-remove-item" data-idx="${idx}" title="삭제">x</button>
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `
      : '';

    modal.innerHTML = `
      <div class="modal-content" style="max-width:580px;">
        <div class="modal-title">경기장 전광판 편집 (관리자 전용)</div>

        <div class="jumbotron-preview-box">
          ${
            hasImgs
              ? `
                <div class="jumbotron-preview-media">
                  <img src="${escapeHtml(activeSrc)}" alt="전광판 이미지" />
                  ${draftImages.length > 1 ? `<span class="jumbotron-slide-badge num">${activePreviewIndex + 1} / ${draftImages.length}</span>` : ''}
                </div>
              `
              : ''
          }
          <div class="jumbotron-preview-info" style="${hasImgs ? '' : 'text-align:center;'}">
            <div class="jumbotron-preview-headline">${previewHeadline}</div>
            <div class="jumbotron-preview-score num">2  -  1</div>
            <div class="jumbotron-preview-timer num">45:00 [2H]</div>
          </div>
        </div>

        <div class="jumbotron-field">
          <label for="jumbo-text-input">전광판 표시 문구 (최대 36자)</label>
          <input
            type="text"
            id="jumbo-text-input"
            class="modal-text-input"
            maxlength="36"
            placeholder="${escapeHtml(APP_META.arenaName.toUpperCase())}"
            value="${escapeHtml(draftText)}"
          />
        </div>

        <div class="jumbotron-field">
          <label for="jumbo-file-input">이미지 선택 (여러 장 동시/순차 선택 · 최대 ${MAX_JUMBOTRON_IMAGES}장)</label>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <label class="btn btn-secondary" style="cursor:pointer;padding:8px 14px;font-size:12px;">
              이미지 선택 (여러 장)
              <input type="file" id="jumbo-file-input" accept="image/*" multiple style="display:none;" />
            </label>
            <button type="button" class="btn btn-secondary" id="jumbo-clear-img" style="padding:8px 12px;font-size:12px;" ${hasImgs ? '' : 'disabled'}>
              전체 제거
            </button>
            <span class="num" style="font-size:11.5px;color:var(--color-text-muted);margin-left:auto;">
              ${draftImages.length} / ${MAX_JUMBOTRON_IMAGES}장
            </span>
          </div>
          <div class="jumbotron-hint">
            블루·시안 스타디움 LED 톤에 맞게 색상 자동 최적화 · 여러 장 등록 시 1번부터 순서대로 4초마다 전환
          </div>
          ${queueHtml}
        </div>

        <div class="jumbotron-field">
          <label for="jumbo-url-input">또는 이미지 URL 추가</label>
          <div style="display:flex;gap:8px;">
            <input
              type="url"
              id="jumbo-url-input"
              class="modal-text-input"
              placeholder="https://example.com/banner.png"
              value="${escapeHtml(draftUrlInput)}"
            />
            <button type="button" class="btn btn-secondary" id="jumbo-apply-url" style="flex-shrink:0;padding:8px 12px;font-size:12px;">
              추가
            </button>
          </div>
        </div>

        <div class="jumbotron-sync-box">
          <div class="jumbotron-sync-header">
            <div>
              <div style="font-size:12px;font-weight:800;color:var(--color-text-primary);">다른 컴퓨터 연동 (실시간 동기화)</div>
              <div class="jumbotron-sync-status">${escapeHtml(getSyncStatusText())}</div>
            </div>
            <button type="button" class="btn btn-secondary" id="jumbo-toggle-sync-config" style="padding:5px 10px;font-size:11px;min-height:30px;">
              ${syncPanelOpen ? '설정 접기' : '원격 설정'}
            </button>
          </div>

          <div class="jumbotron-sync-btn-group">
            <button type="button" class="btn btn-secondary" id="jumbo-pull-remote">원격 동기화 불러오기</button>
            <button type="button" class="btn btn-secondary" id="jumbo-copy-link">연동 링크 복사</button>
            <button type="button" class="btn btn-secondary" id="jumbo-export-json">동기화 파일 저장</button>
            <label class="btn btn-secondary" style="cursor:pointer;">
              파일 불러오기
              <input type="file" id="jumbo-import-json" accept="application/json,.json" style="display:none;" />
            </label>
          </div>

          ${
            syncPanelOpen
              ? `
              <div class="jumbotron-sync-fields">
                <div class="jumbotron-sync-row">
                  <label for="jumbo-gh-token">GitHub 토큰 (이 관리자 PC에만 보관 · 저장 시 다른 PC 자동 동기화)</label>
                  <input
                    type="password"
                    id="jumbo-gh-token"
                    class="modal-text-input"
                    placeholder="github_pat_... 또는 ghp_... (Contents 권한)"
                    value="${escapeHtml(draftGithubToken)}"
                    autocomplete="off"
                  />
                </div>
                <div class="jumbotron-sync-row">
                  <label for="jumbo-cloud-url">또는 클라우드 JSON URL (Firebase RTDB / 외부 JSON 엔드포인트)</label>
                  <input
                    type="url"
                    id="jumbo-cloud-url"
                    class="modal-text-input"
                    placeholder="https://.../jumbotron-config.json"
                    value="${escapeHtml(draftCloudUrl)}"
                  />
                </div>
              </div>
              `
              : ''
          }
        </div>

        <div class="modal-actions" style="margin-top:16px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="jumbo-save-btn">저장 및 적용</button>
          <button type="button" class="btn btn-secondary" id="jumbo-reset-btn">기본값 초기화</button>
          <button type="button" class="btn btn-secondary" id="jumbo-close-btn">닫기</button>
        </div>
      </div>
    `;

    const textInput = modal.querySelector('#jumbo-text-input') as HTMLInputElement | null;
    const headlineEl = modal.querySelector('.jumbotron-preview-headline') as HTMLElement | null;
    const fileInput = modal.querySelector('#jumbo-file-input') as HTMLInputElement | null;
    const urlInput = modal.querySelector('#jumbo-url-input') as HTMLInputElement | null;
    const ghTokenInput = modal.querySelector('#jumbo-gh-token') as HTMLInputElement | null;
    const cloudUrlInput = modal.querySelector('#jumbo-cloud-url') as HTMLInputElement | null;

    textInput?.addEventListener('input', () => {
      draftText = textInput.value.slice(0, 36);
      if (headlineEl) {
        headlineEl.textContent = draftText.trim() || APP_META.arenaName.toUpperCase();
      }
    });

    ghTokenInput?.addEventListener('input', () => {
      draftGithubToken = ghTokenInput.value.trim();
    });

    cloudUrlInput?.addEventListener('input', () => {
      draftCloudUrl = cloudUrlInput.value.trim();
    });

    modal.querySelector('#jumbo-toggle-sync-config')?.addEventListener('click', () => {
      syncPanelOpen = !syncPanelOpen;
      renderContent();
    });

    fileInput?.addEventListener('change', async () => {
      const files = Array.from(fileInput.files || []);
      if (files.length === 0) return;

      const remainingSlots = MAX_JUMBOTRON_IMAGES - draftImages.length;
      if (remainingSlots <= 0) {
        showToast(`최대 ${MAX_JUMBOTRON_IMAGES}장까지 등록할 수 있습니다.`, 'warning');
        return;
      }

      const startIndex = draftImages.length;
      let addedCount = 0;
      const truncated = files.length > remainingSlots;
      const targetFiles = files.slice(0, remainingSlots);

      for (const file of targetFiles) {
        try {
          const optimizedUrl = await optimizeJumbotronImageFile(file);
          if (!modal.isConnected) return;
          draftImages.push(optimizedUrl);
          addedCount++;
        } catch {
          // Skip unreadable file while preserving sequence for remaining valid files
        }
      }

      if (addedCount > 0) {
        clearedByUser = false;
        activePreviewIndex = startIndex;
        renderContent();
        if (truncated) {
          showToast(`${addedCount}장을 색상 최적화해 순서대로 추가했습니다. (최대 ${MAX_JUMBOTRON_IMAGES}장 제한)`, 'warning');
        } else {
          showToast(`${addedCount}장의 이미지가 색상 최적화되어 순서대로 추가되었습니다.`, 'success');
        }
      } else {
        showToast('이미지를 불러오지 못했습니다.', 'danger');
      }
    });

    modal.querySelector('#jumbo-apply-url')?.addEventListener('click', async () => {
      const rawUrl = (urlInput?.value || '').trim();
      if (!rawUrl) return;
      if (draftImages.length >= MAX_JUMBOTRON_IMAGES) {
        showToast(`최대 ${MAX_JUMBOTRON_IMAGES}장까지 등록할 수 있습니다.`, 'warning');
        return;
      }

      try {
        const optimizedUrl = await optimizeJumbotronImageUrl(rawUrl);
        if (!modal.isConnected) return;
        clearedByUser = false;
        draftImages.push(optimizedUrl);
        activePreviewIndex = draftImages.length - 1;
        draftUrlInput = '';
        renderContent();
        showToast('URL 이미지를 색상 최적화하여 대기열에 추가했습니다.', 'success');
      } catch {
        showToast('유효한 이미지 주소를 확인해 주세요.', 'danger');
      }
    });

    modal.querySelector('#jumbo-pull-remote')?.addEventListener('click', async () => {
      saveSyncCredentials({ cloudUrl: draftCloudUrl, githubToken: draftGithubToken });
      const res = await syncJumbotronFromRemote(true);
      if (!modal.isConnected) return;
      if (res.applied) {
        const synced = gameStore.getState();
        draftText = synced.jumbotronText;
        draftImages = [...synced.jumbotronImages];
        activePreviewIndex = 0;
        renderContent();
        showToast(`${res.source || '원격 서버'}에서 최신 전광판 설정을 불러왔습니다.`, 'success');
      } else {
        showToast('원격 전광판 설정이 아직 등록되지 않았습니다.', 'warning');
      }
    });

    modal.querySelector('#jumbo-copy-link')?.addEventListener('click', async () => {
      const res = buildJumbotronShareUrl(draftText, draftImages, Date.now());
      if (!res.ok || !res.url) {
        showToast(res.reason || '연동 링크를 만들 수 없습니다.', 'warning');
        return;
      }
      try {
        await navigator.clipboard.writeText(res.url);
        showToast('다른 컴퓨터에서 바로 여는 전광판 연동 링크가 복사되었습니다.', 'success');
      } catch {
        window.prompt('아래 링크를 복사해 다른 컴퓨터에서 열어 주세요:', res.url);
      }
    });

    modal.querySelector('#jumbo-export-json')?.addEventListener('click', () => {
      const jsonStr = exportJumbotronJson({
        version: 1,
        updatedAt: Date.now(),
        text: draftText,
        images: draftImages,
      });
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'jumbotron-config.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('전광판 동기화 파일(.json)이 저장되었습니다.', 'success');
    });

    const importJsonInput = modal.querySelector('#jumbo-import-json') as HTMLInputElement | null;
    importJsonInput?.addEventListener('change', async () => {
      const file = importJsonInput.files?.[0];
      if (!file) return;
      try {
        const raw = await file.text();
        const parsed = parseJumbotronJson(raw);
        if (!parsed) {
          showToast('올바른 전광판 동기화(.json) 파일이 아닙니다.', 'danger');
          return;
        }
        clearedByUser = false;
        draftText = parsed.text;
        draftImages = parsed.images;
        activePreviewIndex = 0;
        renderContent();
        showToast('동기화 파일에서 전광판 설정을 불러왔습니다. [저장 및 적용]을 눌러 반영하세요.', 'success');
      } catch {
        showToast('파일을 읽는 중 오류가 발생했습니다.', 'danger');
      }
    });

    // Ordered queue interactions: preview select, move left/right, remove single
    modal.querySelectorAll('.jumbotron-queue-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        const idx = Number((item as HTMLElement).dataset.idx);
        if (!Number.isNaN(idx) && idx >= 0 && idx < draftImages.length) {
          activePreviewIndex = idx;
          updatePreviewSlideDom();
        }
      });
    });

    modal.querySelectorAll('.jumbo-move-left').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number((btn as HTMLElement).dataset.idx);
        if (idx > 0 && idx < draftImages.length) {
          const tmp = draftImages[idx - 1];
          draftImages[idx - 1] = draftImages[idx];
          draftImages[idx] = tmp;
          if (activePreviewIndex === idx) activePreviewIndex = idx - 1;
          else if (activePreviewIndex === idx - 1) activePreviewIndex = idx;
          renderContent();
        }
      });
    });

    modal.querySelectorAll('.jumbo-move-right').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number((btn as HTMLElement).dataset.idx);
        if (idx >= 0 && idx < draftImages.length - 1) {
          const tmp = draftImages[idx + 1];
          draftImages[idx + 1] = draftImages[idx];
          draftImages[idx] = tmp;
          if (activePreviewIndex === idx) activePreviewIndex = idx + 1;
          else if (activePreviewIndex === idx + 1) activePreviewIndex = idx;
          renderContent();
        }
      });
    });

    modal.querySelectorAll('.jumbo-remove-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number((btn as HTMLElement).dataset.idx);
        if (idx >= 0 && idx < draftImages.length) {
          draftImages.splice(idx, 1);
          if (activePreviewIndex >= draftImages.length) {
            activePreviewIndex = Math.max(0, draftImages.length - 1);
          }
          renderContent();
        }
      });
    });

    modal.querySelector('#jumbo-clear-img')?.addEventListener('click', () => {
      clearedByUser = true;
      draftImages = [];
      activePreviewIndex = 0;
      draftUrlInput = '';
      renderContent();
    });

    modal.querySelector('#jumbo-save-btn')?.addEventListener('click', async () => {
      const nowTs = Date.now();
      saveSyncCredentials({ cloudUrl: draftCloudUrl, githubToken: draftGithubToken });
      gameStore.getState().setJumbotronConfig(draftText, draftImages, nowTs);

      const hasCloudTarget = Boolean(draftCloudUrl.trim() || draftGithubToken.trim());
      if (hasCloudTarget) {
        const pubRes = await publishJumbotronToCloud({
          version: 1,
          updatedAt: nowTs,
          text: draftText,
          images: draftImages,
        });
        if (pubRes.ok) {
          showToast(`전광판 저장 및 [${pubRes.target}] 실시간 연동 완료!`, 'success');
        } else {
          showToast(`로컬 저장 완료 (원격 게시 실패: ${pubRes.error})`, 'warning');
        }
      } else {
        showToast('경기장 전광판 설정이 저장되었습니다.', 'success');
      }
      closeModal();
    });

    modal.querySelector('#jumbo-reset-btn')?.addEventListener('click', async () => {
      const nowTs = Date.now();
      clearedByUser = true;
      draftText = '';
      draftImages = [];
      activePreviewIndex = 0;
      draftUrlInput = '';
      saveSyncCredentials({ cloudUrl: draftCloudUrl, githubToken: draftGithubToken });
      gameStore.getState().setJumbotronConfig('', [], nowTs);

      if (draftCloudUrl.trim() || draftGithubToken.trim()) {
        await publishJumbotronToCloud({ version: 1, updatedAt: nowTs, text: '', images: [] });
      }
      showToast('전광판이 기본 상태로 초기화되었습니다.');
      renderContent();
    });

    modal.querySelector('#jumbo-close-btn')?.addEventListener('click', closeModal);
  };

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  renderContent();

  // Auto-optimize any legacy saved images on modal open so preview harmonizes immediately
  if (draftImages.length > 0) {
    const initialSnapshot = [...draftImages];
    void (async () => {
      const upgraded = await Promise.all(
        initialSnapshot.map((src) =>
          src.startsWith('data:image/webp')
            ? Promise.resolve(src)
            : optimizeJumbotronImageUrl(src).catch(() => src)
        )
      );
      if (!modal.isConnected || clearedByUser) return;
      const changed = upgraded.some((val, i) => val !== initialSnapshot[i]);
      if (changed && draftImages.length === initialSnapshot.length) {
        draftImages = upgraded;
        renderContent();
      }
    })();
  }

  return modal;
}
