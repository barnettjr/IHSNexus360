import { exportUserSnapshot, mergeUserSnapshot, type UserBackupPayload } from '../db/storage';

const SYNC_FILENAME = 'scriptura_encrypted_sync_v1.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email';
const DRIVE_TOKEN_LS_KEY = 'scriptura.driveAuth.v1';

export class DriveAuthRequiredError extends Error {
  constructor(message = 'Google Drive session expired. Tap Reconnect to resume auto-sync.') {
    super(message);
    this.name = 'DriveAuthRequiredError';
  }
}

export interface EncryptedEnvelope {
  format: 'scriptura-e2ee-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations = 210000): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptPayload(payload: UserBackupPayload, passphrase: string): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plainBytes);
  return {
    format: 'scriptura-e2ee-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: 210000,
    saltB64: bytesToB64(salt),
    ivB64: bytesToB64(iv),
    ciphertextB64: bytesToB64(new Uint8Array(cipherBuf)),
    updatedAt: new Date().toISOString(),
  };
}

export async function decryptPayload(env: EncryptedEnvelope, passphrase: string): Promise<UserBackupPayload> {
  if (env.format !== 'scriptura-e2ee-v1') throw new Error('Unsupported backup envelope format.');
  const salt = b64ToBytes(env.saltB64);
  const iv = b64ToBytes(env.ivB64);
  const cipher = b64ToBytes(env.ciphertextB64);
  const key = await deriveAesKey(passphrase, salt, env.iterations || 210000);
  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
    return JSON.parse(new TextDecoder().decode(plainBuf)) as UserBackupPayload;
  } catch {
    throw new Error('Decryption failed. Verify your personal encryption passphrase.');
  }
}

// ============================================================================
// GOOGLE IDENTITY SERVICES OAUTH (Persisted token + Silent refresh + Clean Errors)
// ============================================================================
interface PersistedDriveAuth {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

let cachedAccessToken: string | null = null;
let cachedTokenExpiry = 0;
let cachedEmail: string | null = null;

function hydrateCachedToken(): void {
  if (cachedAccessToken) return;
  try {
    const raw = localStorage.getItem(DRIVE_TOKEN_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedDriveAuth;
    if (parsed?.accessToken && typeof parsed.expiresAt === 'number' && Date.now() < parsed.expiresAt - 30_000) {
      cachedAccessToken = parsed.accessToken;
      cachedTokenExpiry = parsed.expiresAt;
      cachedEmail = parsed.email || null;
    }
  } catch {
    // Ignore
  }
}

function saveCachedToken(token: string, expiresAt: number, email?: string): void {
  cachedAccessToken = token;
  cachedTokenExpiry = expiresAt;
  if (email) cachedEmail = email;
  try {
    const payload: PersistedDriveAuth = { accessToken: token, expiresAt, email: cachedEmail || email };
    localStorage.setItem(DRIVE_TOKEN_LS_KEY, JSON.stringify(payload));
  } catch {
    // Ignore
  }
}

export function clearDriveAuthToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiry = 0;
  try {
    localStorage.removeItem(DRIVE_TOKEN_LS_KEY);
  } catch {
    // Ignore
  }
}

export function hasActiveDriveToken(): boolean {
  hydrateCachedToken();
  return Boolean(cachedAccessToken && Date.now() < cachedTokenExpiry - 60_000);
}

// Lazy-load Google Identity Services only when user enables/connects Google Drive
let gsiLoaded = false;
function loadGoogleGsiScript(): Promise<void> {
  if (gsiLoaded || (typeof window !== 'undefined' && (window as unknown as Record<string, unknown>).google)) {
    gsiLoaded = true;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => {
        gsiLoaded = true;
        resolve();
      });
      existing.addEventListener('error', () => reject(new Error('Could not load Google Identity Services.')));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    s.onload = () => {
      gsiLoaded = true;
      resolve();
    };
    s.onerror = () => reject(new Error('Could not load Google Identity Services (check internet connection).'));
    document.head.appendChild(s);
  });
}

interface GisTokenClientConfig {
  client_id: string;
  scope: string;
  hint?: string;
  callback: (resp: { access_token?: string; expires_in?: number; error?: string; error_description?: string }) => void;
  error_callback?: (err: { type?: string; message?: string }) => void;
}

export interface DriveTokenOptions {
  interactive?: boolean;
  loginHint?: string;
  forceConsent?: boolean;
}

export async function requestPersonalGoogleDriveToken(
  clientId: string,
  options: DriveTokenOptions = {}
): Promise<{ accessToken: string; email: string }> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Enter your Google OAuth Web Client ID in Settings first.');
  }
  const interactive = options.interactive ?? true;
  const loginHint = options.loginHint || cachedEmail || undefined;

  await loadGoogleGsiScript();
  const g = (window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: GisTokenClientConfig) => {
            requestAccessToken: (opts?: { prompt?: string; hint?: string }) => void;
          };
        };
      };
    };
  }).google;

  if (!g?.accounts?.oauth2) {
    throw new Error('Google OAuth client unavailable.');
  }

  const token = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const timeoutMs = interactive ? 120_000 : 8_000;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        interactive
          ? new Error('Google sign-in timed out. Please try again.')
          : new DriveAuthRequiredError('Background Google Drive token refresh timed out.')
      );
    }, timeoutMs);

    const finish = (err: Error | null, accessToken?: string) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      if (err || !accessToken) reject(err || new DriveAuthRequiredError());
      else resolve(accessToken);
    };

    const client = g.accounts!.oauth2!.initTokenClient({
      client_id: cleanId,
      scope: DRIVE_SCOPE,
      hint: loginHint,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          if (!interactive) {
            finish(new DriveAuthRequiredError(resp.error_description || resp.error || 'Google session refresh needed.'));
          } else {
            finish(new Error(resp.error_description || resp.error || 'Google sign-in cancelled.'));
          }
          return;
        }
        const expiresAt = Date.now() + (resp.expires_in || 3500) * 1000;
        saveCachedToken(resp.access_token, expiresAt, loginHint);
        finish(null, resp.access_token);
      },
      error_callback: (err) => {
        if (!interactive) {
          finish(new DriveAuthRequiredError(err?.message || err?.type || 'Popup blocked for background token refresh.'));
        } else {
          finish(new Error(err?.message || (err?.type === 'popup_closed' ? 'Google sign-in window was closed.' : 'Google sign-in blocked by browser popup blocker.')));
        }
      },
    });

    const promptVal = !interactive
      ? ''
      : options.forceConsent
        ? 'consent'
        : loginHint
          ? ''
          : 'consent';

    client.requestAccessToken({ prompt: promptVal, hint: loginHint });
  });

  // Fetch signed-in user email for display (reuse hint if offline/rate-limited)
  let email = loginHint || 'Personal Google Drive';
  try {
    const uResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (uResp.ok) {
      const info = (await uResp.json()) as { email?: string };
      if (info.email) {
        email = info.email;
        saveCachedToken(token, cachedTokenExpiry, email);
      }
    }
  } catch {
    // Non-critical
  }

  return { accessToken: token, email };
}

async function getValidToken(clientId: string, options: DriveTokenOptions = {}): Promise<string> {
  hydrateCachedToken();
  if (cachedAccessToken && Date.now() < cachedTokenExpiry - 60_000) {
    return cachedAccessToken;
  }
  // Background auto-sync should NOT open intrusive popups when the token expired;
  // only attempt silent refresh if we have a connected email hint, otherwise surface DriveAuthRequiredError cleanly.
  if (options.interactive === false && !options.loginHint && !cachedEmail) {
    throw new DriveAuthRequiredError();
  }
  const { accessToken } = await requestPersonalGoogleDriveToken(clientId, options);
  return accessToken;
}

async function findAppDataFileMeta(token: string): Promise<{ id: string; modifiedTime: string } | null> {
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${encodeURIComponent(
    `name='${SYNC_FILENAME}' and trashed=false`
  )}&fields=files(id,name,modifiedTime)`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (resp.status === 401) {
    clearDriveAuthToken();
    throw new DriveAuthRequiredError('Google Drive authorization expired.');
  }
  if (!resp.ok) throw new Error(`Google Drive list failed (${resp.status})`);
  const json = (await resp.json()) as { files?: Array<{ id: string; modifiedTime?: string }> };
  const first = json.files?.[0];
  return first ? { id: first.id, modifiedTime: first.modifiedTime || '' } : null;
}

export interface DriveSyncOptions {
  interactive?: boolean;
  loginHint?: string;
  hasLocalChanges?: boolean;
  lastRemoteModifiedTime?: string | null;
}

export interface DriveSyncResult {
  mergedNotes: number;
  deletedCount: number;
  totalApplied: number;
  uploadedNotes: number;
  syncedAt: string;
  remoteModifiedTime: string | null;
  skipped: boolean;
}

/**
 * Bidirectional End-to-End Encrypted Sync with the signed-in user's own private Google Drive appDataFolder.
 * Supports background auto-sync, deletion tombstones, token persistence, and unchanged-remote fast skip.
 */
export async function syncWithPersonalGoogleDrive(
  clientId: string,
  passphrase: string,
  options: DriveSyncOptions = {}
): Promise<DriveSyncResult> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Set an encryption passphrase (at least 6 characters) before syncing to Google Drive.');
  }

  const interactive = options.interactive ?? true;
  const hasLocalChanges = options.hasLocalChanges ?? true;

  let token = await getValidToken(clientId, {
    interactive,
    loginHint: options.loginHint,
  });

  let existingFile: { id: string; modifiedTime: string } | null = null;
  try {
    existingFile = await findAppDataFileMeta(token);
  } catch (err) {
    if (err instanceof DriveAuthRequiredError && interactive) {
      token = await requestPersonalGoogleDriveToken(clientId, {
        interactive: true,
        loginHint: options.loginHint,
      }).then((r) => r.accessToken);
      existingFile = await findAppDataFileMeta(token);
    } else {
      throw err;
    }
  }

  // Fast no-op optimization for background pull checks when neither local nor remote changed!
  if (
    !hasLocalChanges &&
    existingFile &&
    options.lastRemoteModifiedTime &&
    existingFile.modifiedTime === options.lastRemoteModifiedTime
  ) {
    return {
      mergedNotes: 0,
      deletedCount: 0,
      totalApplied: 0,
      uploadedNotes: 0,
      syncedAt: new Date().toISOString(),
      remoteModifiedTime: existingFile.modifiedTime,
      skipped: true,
    };
  }

  let mergedNotes = 0;
  let deletedCount = 0;
  let totalApplied = 0;

  // 1. Download & tombstone-merge remote encrypted snapshot first whenever remote exists and changed (or first sync)
  if (existingFile && (!options.lastRemoteModifiedTime || existingFile.modifiedTime !== options.lastRemoteModifiedTime)) {
    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${existingFile.id}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (dl.status === 401) {
      clearDriveAuthToken();
      throw new DriveAuthRequiredError();
    }
    if (dl.ok) {
      const remoteEnv = (await dl.json()) as EncryptedEnvelope;
      const remotePayload = await decryptPayload(remoteEnv, passphrase);
      const mergeRes = await mergeUserSnapshot(remotePayload);
      mergedNotes = mergeRes.mergedNotes;
      deletedCount = mergeRes.deletedCount;
      totalApplied = mergeRes.totalApplied;
    }
  }

  // If this was a pure pull check with zero pending local changes and we already had a remote file, skip redundant upload!
  const shouldUpload = hasLocalChanges || !existingFile || !options.lastRemoteModifiedTime;
  if (!shouldUpload && existingFile) {
    return {
      mergedNotes,
      deletedCount,
      totalApplied,
      uploadedNotes: 0,
      syncedAt: new Date().toISOString(),
      remoteModifiedTime: existingFile.modifiedTime,
      skipped: false,
    };
  }

  // 2. Re-export merged local snapshot (including deletion tombstones), encrypt locally with AES-256-GCM, and upload
  const localSnapshot = await exportUserSnapshot();
  const encrypted = await encryptPayload(localSnapshot, passphrase);
  const bodyJson = JSON.stringify(encrypted);
  let newModifiedTime: string | null = existingFile?.modifiedTime || null;

  if (existingFile) {
    const up = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=media&fields=id,modifiedTime`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: bodyJson,
      }
    );
    if (up.status === 401) {
      clearDriveAuthToken();
      throw new DriveAuthRequiredError();
    }
    if (!up.ok) throw new Error(`Google Drive upload failed (${up.status})`);
    const upJson = (await up.json().catch(() => ({}))) as { modifiedTime?: string };
    if (upJson.modifiedTime) newModifiedTime = upJson.modifiedTime;
  } else {
    const boundary = '-------scriptura314159';
    const metadata = JSON.stringify({ name: SYNC_FILENAME, parents: ['appDataFolder'] });
    const multipartBody =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${bodyJson}\r\n` +
      `--${boundary}--`;
    const up = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    if (up.status === 401) {
      clearDriveAuthToken();
      throw new DriveAuthRequiredError();
    }
    if (!up.ok) throw new Error(`Google Drive create failed (${up.status})`);
    const upJson = (await up.json().catch(() => ({}))) as { modifiedTime?: string };
    if (upJson.modifiedTime) newModifiedTime = upJson.modifiedTime;
  }

  return {
    mergedNotes,
    deletedCount,
    totalApplied,
    uploadedNotes: localSnapshot.notes.length,
    syncedAt: new Date().toISOString(),
    remoteModifiedTime: newModifiedTime,
    skipped: false,
  };
}

export function disconnectPersonalGoogleDrive(): void {
  clearDriveAuthToken();
  cachedEmail = null;
}
