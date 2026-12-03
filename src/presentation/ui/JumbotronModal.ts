import { APP_META } from '../../shared/config/appMeta';
import { gameStore } from '../../infrastructure/stores/gameStore';
import { showToast } from './components';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resizeImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('빈 이미지 데이터입니다.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxW = 320;
        const maxH = 180;
        const scale = Math.min(maxW / (img.width || maxW), maxH / (img.height || maxH), 1);
        const w = Math.max(1, Math.round((img.width || maxW) * scale));
        const h = Math.max(1, Math.round((img.height || maxH) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.84));
        } catch {
          resolve(src);
        }
      };
      img.onerror = () => reject(new Error('이미지 형식을 불러올 수 없습니다.'));
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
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
 * Opens an editor modal where the admin can customize stadium Jumbotron text and insert an image
 * (local file upload resized onto a 320x180 canvas or image URL). Requires Settings admin verification.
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
  let draftImage: string | null = initialState.jumbotronImageDataUrl || null;
  let draftUrlInput = draftImage && /^https?:\/\//i.test(draftImage) ? draftImage : '';

  const closeModal = () => {
    modal.remove();
    if (onClose) onClose();
  };

  const renderContent = () => {
    const previewHeadline = escapeHtml(draftText.trim() || APP_META.arenaName.toUpperCase());
    const hasImg = Boolean(draftImage);

    modal.innerHTML = `
      <div class="modal-content" style="max-width:500px;">
        <div class="modal-title">경기장 전광판 편집 (글 · 이미지)</div>

        <div class="jumbotron-preview-box">
          ${
            hasImg
              ? `<div class="jumbotron-preview-media"><img src="${escapeHtml(draftImage!)}" alt="전광판 이미지" /></div>`
              : ''
          }
          <div class="jumbotron-preview-info" style="${hasImg ? '' : 'text-align:center;'}">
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
          <label for="jumbo-file-input">이미지 파일 업로드 (PNG / JPG / WEBP)</label>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <label class="btn btn-secondary" style="cursor:pointer;padding:8px 14px;font-size:12px;">
              이미지 선택
              <input type="file" id="jumbo-file-input" accept="image/*" style="display:none;" />
            </label>
            <button type="button" class="btn btn-secondary" id="jumbo-clear-img" style="padding:8px 12px;font-size:12px;" ${hasImg ? '' : 'disabled'}>
              이미지 제거
            </button>
          </div>
        </div>

        <div class="jumbotron-field">
          <label for="jumbo-url-input">또는 이미지 URL 입력</label>
          <div style="display:flex;gap:8px;">
            <input
              type="url"
              id="jumbo-url-input"
              class="modal-text-input"
              placeholder="https://example.com/banner.png"
              value="${escapeHtml(draftUrlInput)}"
            />
            <button type="button" class="btn btn-secondary" id="jumbo-apply-url" style="flex-shrink:0;padding:8px 12px;font-size:12px;">
              적용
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
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        draftImage = await resizeImageFileToDataUrl(file);
        draftUrlInput = '';
        renderContent();
        showToast('전광판 이미지가 준비되었습니다.', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '이미지 변환에 실패했습니다.', 'danger');
      }
    });

    modal.querySelector('#jumbo-apply-url')?.addEventListener('click', () => {
      const rawUrl = (urlInput?.value || '').trim();
      if (!rawUrl) return;
      draftUrlInput = rawUrl;
      const probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.onload = () => {
        draftImage = rawUrl;
        renderContent();
        showToast('전광판 URL 이미지가 적용되었습니다.', 'success');
      };
      probe.onerror = () => {
        // Still allow direct URL attempt in preview if CORS header blocks probe
        draftImage = rawUrl;
        renderContent();
        showToast('이미지 URL을 미리보기에 설정했습니다.');
      };
      probe.src = rawUrl;
    });

    modal.querySelector('#jumbo-clear-img')?.addEventListener('click', () => {
      draftImage = null;
      draftUrlInput = '';
      renderContent();
    });

    modal.querySelector('#jumbo-save-btn')?.addEventListener('click', () => {
      gameStore.getState().setJumbotronConfig(draftText, draftImage);
      showToast('경기장 전광판 설정이 저장되었습니다.', 'success');
      closeModal();
    });

    modal.querySelector('#jumbo-reset-btn')?.addEventListener('click', () => {
      draftText = '';
      draftImage = null;
      draftUrlInput = '';
      gameStore.getState().setJumbotronConfig('', null);
      showToast('전광판이 기본 상태로 초기화되었습니다.');
      renderContent();
    });

    modal.querySelector('#jumbo-close-btn')?.addEventListener('click', closeModal);
  };

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  renderContent();
  return modal;
}
