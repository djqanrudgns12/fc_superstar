import { APP_META } from '../../shared/config/appMeta';
import { gameStore } from '../../infrastructure/stores/gameStore';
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
 * multiple images, automatically color-optimized for dark LED and played in exact order.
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
  let draftText = initialState.jumbotronText || '';
  let draftImages: string[] =
    initialState.jumbotronImages && initialState.jumbotronImages.length > 0
      ? [...initialState.jumbotronImages]
      : initialState.jumbotronImageDataUrl
        ? [initialState.jumbotronImageDataUrl]
        : [];
  let activePreviewIndex = 0;
  let draftUrlInput = '';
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
      <div class="modal-content" style="max-width:560px;">
        <div class="modal-title">경기장 전광판 편집 (글 · 멀티 이미지)</div>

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
            어두운 전광판 배경에 맞게 색상 자동 최적화 · 여러 장 등록 시 1번부터 순서대로 4초마다 전환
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

        <div class="modal-actions" style="margin-top:18px;flex-wrap:wrap;">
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

    textInput?.addEventListener('input', () => {
      draftText = textInput.value.slice(0, 36);
      if (headlineEl) {
        headlineEl.textContent = draftText.trim() || APP_META.arenaName.toUpperCase();
      }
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

    modal.querySelector('#jumbo-save-btn')?.addEventListener('click', () => {
      gameStore.getState().setJumbotronConfig(draftText, draftImages);
      showToast('경기장 전광판 설정이 저장되었습니다.', 'success');
      closeModal();
    });

    modal.querySelector('#jumbo-reset-btn')?.addEventListener('click', () => {
      clearedByUser = true;
      draftText = '';
      draftImages = [];
      activePreviewIndex = 0;
      draftUrlInput = '';
      gameStore.getState().setJumbotronConfig('', []);
      showToast('전광판이 기본 상태로 초기화되었습니다.');
      renderContent();
    });

    modal.querySelector('#jumbo-close-btn')?.addEventListener('click', closeModal);
  };

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  renderContent();

  // Auto-optimize any legacy saved images on modal open so preview immediately harmonizes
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
