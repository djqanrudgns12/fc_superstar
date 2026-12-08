import { gameStore } from '../stores/gameStore';

const DEFAULT_REPO_OWNER = 'djqanrudgns12';
const DEFAULT_REPO_NAME = 'fc_superstar';
const DEFAULT_CONFIG_PATH = 'public/jumbotron-config.json';
const DEFAULT_RAW_CONFIG_URL = `https://raw.githubusercontent.com/${DEFAULT_REPO_OWNER}/${DEFAULT_REPO_NAME}/main/${DEFAULT_CONFIG_PATH}`;

const STORAGE_KEY_SYNC_URL = 'fc_superstar_jumbo_sync_url';
const STORAGE_KEY_GH_TOKEN = 'fc_superstar_jumbo_gh_token';
const MAX_SYNC_IMAGES = 8;

export interface RemoteJumbotronPayload {
  version: number;
  updatedAt: number;
  text: string;
  images: string[];
}

export interface SyncCredentials {
  cloudUrl: string;
  githubToken: string;
}

function safeReadLocal(key: string): string {
  try {
    return (window.localStorage.getItem(key) || '').trim();
  } catch {
    return '';
  }
}

function safeWriteLocal(key: string, value: string): void {
  try {
    const clean = value.trim();
    if (clean) {
      window.localStorage.setItem(key, clean);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore private mode / storage quota restrictions
  }
}

export function getSyncCredentials(): SyncCredentials {
  return {
    cloudUrl: safeReadLocal(STORAGE_KEY_SYNC_URL),
    githubToken: safeReadLocal(STORAGE_KEY_GH_TOKEN),
  };
}

export function saveSyncCredentials(creds: Partial<SyncCredentials>): void {
  if (typeof creds.cloudUrl === 'string') {
    safeWriteLocal(STORAGE_KEY_SYNC_URL, creds.cloudUrl);
  }
  if (typeof creds.githubToken === 'string') {
    safeWriteLocal(STORAGE_KEY_GH_TOKEN, creds.githubToken);
  }
}

function encodeBase64Utf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function toBase64Url(raw: string): string {
  return encodeBase64Utf8(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64Url: string): string {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  return decodeBase64Utf8(padded);
}

export function normalizePayload(raw: unknown): RemoteJumbotronPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
  const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 36) : '';
  const images = Array.isArray(obj.images)
    ? obj.images
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, MAX_SYNC_IMAGES)
    : [];

  return {
    version: 1,
    updatedAt,
    text,
    images,
  };
}

export function readSyncParamsFromUrl(): { payload: RemoteJumbotronPayload | null; syncUrl: string | null } {
  let detectedSyncUrl: string | null = null;
  let detectedPayload: RemoteJumbotronPayload | null = null;

  try {
    const urlObj = new URL(window.location.href);
    const paramSyncUrl = (urlObj.searchParams.get('syncUrl') || '').trim();
    if (paramSyncUrl && /^https?:\/\//i.test(paramSyncUrl)) {
      detectedSyncUrl = paramSyncUrl;
      saveSyncCredentials({ cloudUrl: paramSyncUrl });
    }

    const hash = urlObj.hash || '';
    if (hash.startsWith('#jumbo=')) {
      const encoded = hash.slice('#jumbo='.length);
      if (encoded) {
        const json = fromBase64Url(encoded);
        const parsed = normalizePayload(JSON.parse(json));
        if (parsed) {
          detectedPayload = {
            ...parsed,
            updatedAt: parsed.updatedAt > 0 ? parsed.updatedAt : Date.now(),
          };
        }
      }
      urlObj.hash = '';
      window.history.replaceState(null, '', urlObj.toString());
    }
  } catch {
    // Ignore malformed share hashes or URL restrictions
  }

  return { payload: detectedPayload, syncUrl: detectedSyncUrl };
}

export function buildJumbotronShareUrl(
  text: string,
  images: string[],
  updatedAt: number
): { ok: boolean; url?: string; reason?: string } {
  const payload: RemoteJumbotronPayload = {
    version: 1,
    updatedAt: updatedAt > 0 ? updatedAt : Date.now(),
    text: text.trim().slice(0, 36),
    images: images.filter((s) => typeof s === 'string' && s.trim().length > 0).slice(0, MAX_SYNC_IMAGES),
  };

  try {
    const creds = getSyncCredentials();
    const baseUrl = new URL(window.location.origin + window.location.pathname);
    if (creds.cloudUrl && /^https?:\/\//i.test(creds.cloudUrl)) {
      baseUrl.searchParams.set('syncUrl', creds.cloudUrl);
    }
    const encoded = toBase64Url(JSON.stringify(payload));
    const finalUrl = `${baseUrl.toString()}#jumbo=${encoded}`;

    if (finalUrl.length > 32000) {
      return {
        ok: false,
        reason: '이미지가 커서 링크 길이를 초과했습니다. 클라우드 연동 또는 동기화 파일 내보내기를 이용해 주세요.',
      };
    }

    return { ok: true, url: finalUrl };
  } catch {
    return { ok: false, reason: '연동 링크 생성에 실패했습니다.' };
  }
}

export async function fetchRemoteJumbotronConfig(): Promise<{ payload: RemoteJumbotronPayload; source: string } | null> {
  const creds = getSyncCredentials();
  const candidates: { label: string; url: string }[] = [];

  if (creds.cloudUrl && /^https?:\/\//i.test(creds.cloudUrl)) {
    const sep = creds.cloudUrl.includes('?') ? '&' : '?';
    candidates.push({
      label: '클라우드 URL',
      url: `${creds.cloudUrl}${sep}t=${Date.now()}`,
    });
  }

  candidates.push({
    label: 'GitHub 원격 설정',
    url: `${DEFAULT_RAW_CONFIG_URL}?t=${Date.now()}`,
  });

  candidates.push({
    label: '배포 기본 설정',
    url: `./jumbotron-config.json?t=${Date.now()}`,
  });

  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate.url, { cache: 'no-store' });
      if (!res.ok) continue;
      const json = await res.json();
      const parsed = normalizePayload(json);
      if (parsed && parsed.updatedAt > 0) {
        return { payload: parsed, source: candidate.label };
      }
    } catch {
      // Try next fallback candidate
    }
  }

  return null;
}

export async function syncJumbotronFromRemote(
  forceApply = false
): Promise<{ applied: boolean; source?: string }> {
  const remote = await fetchRemoteJumbotronConfig();
  if (!remote) return { applied: false };

  const currentTs = gameStore.getState().jumbotronUpdatedAt || 0;
  if (!forceApply && remote.payload.updatedAt <= currentTs) {
    return { applied: false, source: remote.source };
  }

  gameStore
    .getState()
    .setJumbotronConfig(remote.payload.text, remote.payload.images, remote.payload.updatedAt);

  return { applied: true, source: remote.source };
}

export async function publishJumbotronToCloud(
  payload: RemoteJumbotronPayload
): Promise<{ ok: boolean; target?: string; error?: string }> {
  const creds = getSyncCredentials();
  const bodyJson = JSON.stringify(
    {
      version: 1,
      updatedAt: payload.updatedAt > 0 ? payload.updatedAt : Date.now(),
      text: payload.text.trim().slice(0, 36),
      images: payload.images.slice(0, MAX_SYNC_IMAGES),
    },
    null,
    2
  );

  if (creds.cloudUrl && /^https?:\/\//i.test(creds.cloudUrl)) {
    try {
      const res = await fetch(creds.cloudUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: bodyJson,
      });
      if (!res.ok) {
        return { ok: false, error: `클라우드 저장 실패 (HTTP ${res.status})` };
      }
      return { ok: true, target: '클라우드 URL' };
    } catch {
      return { ok: false, error: '클라우드 URL 연결에 실패했습니다.' };
    }
  }

  if (creds.githubToken) {
    const apiUrl = `https://api.github.com/repos/${DEFAULT_REPO_OWNER}/${DEFAULT_REPO_NAME}/contents/${DEFAULT_CONFIG_PATH}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${creds.githubToken}`,
      'Content-Type': 'application/json',
    };

    try {
      let currentSha: string | undefined;
      const getRes = await fetch(`${apiUrl}?ref=main`, { headers, cache: 'no-store' });
      if (getRes.ok) {
        const info = (await getRes.json()) as { sha?: string };
        if (typeof info.sha === 'string') {
          currentSha = info.sha;
        }
      } else if (getRes.status === 401 || getRes.status === 403) {
        return { ok: false, error: 'GitHub 토큰 인증에 실패했습니다. 토큰 권한(Contents: Read/Write)을 확인해 주세요.' };
      }

      const putBody: Record<string, unknown> = {
        message: 'Update stadium jumbotron config',
        content: encodeBase64Utf8(bodyJson),
        branch: 'main',
      };
      if (currentSha) {
        putBody.sha = currentSha;
      }

      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify(putBody),
      });

      if (!putRes.ok) {
        return { ok: false, error: `GitHub 원격 게시 실패 (HTTP ${putRes.status})` };
      }

      return { ok: true, target: 'GitHub 원격 저장소' };
    } catch {
      return { ok: false, error: 'GitHub API 네트워크 요청에 실패했습니다.' };
    }
  }

  return { ok: false, error: '원격 동기화 자격 정보가 설정되지 않았습니다.' };
}

export function exportJumbotronJson(payload: RemoteJumbotronPayload): string {
  return JSON.stringify(
    {
      version: 1,
      updatedAt: payload.updatedAt > 0 ? payload.updatedAt : Date.now(),
      text: payload.text.trim().slice(0, 36),
      images: payload.images.slice(0, MAX_SYNC_IMAGES),
    },
    null,
    2
  );
}

export function parseJumbotronJson(raw: string): RemoteJumbotronPayload | null {
  try {
    const parsed = normalizePayload(JSON.parse(raw));
    if (!parsed) return null;
    return {
      ...parsed,
      updatedAt: parsed.updatedAt > 0 ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}
