import { exportUserSnapshot, mergeUserSnapshot, type UserBackupPayload } from '../db/storage';

const SYNC_FILENAME = 'scriptura_encrypted_sync_v1.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email';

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

// Lazy-load Google Identity Services only when user clicks Connect Google Drive
let gsiLoaded = false;
function loadGoogleGsiScript(): Promise<void> {
  if (gsiLoaded || (window as unknown as Record<string, unknown>).google) {
    gsiLoaded = true;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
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

let cachedAccessToken: string | null = null;
let cachedTokenExpiry = 0;

export async function requestPersonalGoogleDriveToken(clientId: string): Promise<{ accessToken: string; email: string }> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Enter your Google OAuth Web Client ID in Settings first.');
  }
  await loadGoogleGsiScript();
  const g = (window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        };
      };
    };
  }).google;

  if (!g?.accounts?.oauth2) {
    throw new Error('Google OAuth client unavailable.');
  }

  const token = await new Promise<string>((resolve, reject) => {
    const client = g.accounts!.oauth2!.initTokenClient({
      client_id: cleanId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'Google sign-in cancelled.'));
          return;
        }
        cachedAccessToken = resp.access_token;
        cachedTokenExpiry = Date.now() + (resp.expires_in || 3500) * 1000;
        resolve(resp.access_token);
      },
    });
    client.requestAccessToken({ prompt: cachedAccessToken ? '' : 'consent' });
  });

  // Fetch signed-in user email for display
  let email = 'Personal Google Drive';
  try {
    const uResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (uResp.ok) {
      const info = (await uResp.json()) as { email?: string };
      if (info.email) email = info.email;
    }
  } catch {
    // Non-critical
  }

  return { accessToken: token, email };
}

async function getValidToken(clientId: string): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedTokenExpiry - 60_000) {
    return cachedAccessToken;
  }
  const { accessToken } = await requestPersonalGoogleDriveToken(clientId);
  return accessToken;
}

async function findAppDataFileId(token: string): Promise<string | null> {
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${encodeURIComponent(
    `name='${SYNC_FILENAME}' and trashed=false`
  )}&fields=files(id,name,modifiedTime)`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) throw new Error(`Google Drive list failed (${resp.status})`);
  const json = (await resp.json()) as { files?: Array<{ id: string }> };
  return json.files?.[0]?.id ?? null;
}

/**
 * Bidirectional End-to-End Encrypted Sync with the signed-in user's own private Google Drive appDataFolder.
 */
export async function syncWithPersonalGoogleDrive(
  clientId: string,
  passphrase: string
): Promise<{ mergedNotes: number; uploadedNotes: number; syncedAt: string }> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Set an encryption passphrase (at least 6 characters) before syncing to Google Drive.');
  }
  const token = await getValidToken(clientId);
  const existingFileId = await findAppDataFileId(token);

  let mergedNotes = 0;
  // 1. Download & merge remote encrypted snapshot first (if one exists in this user's Drive)
  if (existingFileId) {
    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${existingFileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (dl.ok) {
      const remoteEnv = (await dl.json()) as EncryptedEnvelope;
      const remotePayload = await decryptPayload(remoteEnv, passphrase);
      const mergeRes = await mergeUserSnapshot(remotePayload);
      mergedNotes = mergeRes.mergedNotes;
    }
  }

  // 2. Re-export merged local snapshot, encrypt locally with AES-256-GCM, and upload to user's appDataFolder
  const localSnapshot = await exportUserSnapshot();
  const encrypted = await encryptPayload(localSnapshot, passphrase);
  const bodyJson = JSON.stringify(encrypted);

  if (existingFileId) {
    const up = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: bodyJson,
      }
    );
    if (!up.ok) throw new Error(`Google Drive upload failed (${up.status})`);
  } else {
    const boundary = '-------scriptura314159';
    const metadata = JSON.stringify({ name: SYNC_FILENAME, parents: ['appDataFolder'] });
    const multipartBody =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${bodyJson}\r\n` +
      `--${boundary}--`;
    const up = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    if (!up.ok) throw new Error(`Google Drive create failed (${up.status})`);
  }

  return {
    mergedNotes,
    uploadedNotes: localSnapshot.notes.length,
    syncedAt: new Date().toISOString(),
  };
}

export function disconnectPersonalGoogleDrive(): void {
  cachedAccessToken = null;
  cachedTokenExpiry = 0;
}
