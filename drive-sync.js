// Zero-dependency Google Drive Service Account Auto-Sync for BANGLA BOOK
// Automatically pushes USER DATA.json and uploaded media to Target Folder ID: 1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi
// Configure via either:
//   1. File: service-account.json in the bangla-book project root, OR
//   2. Environment variable: GOOGLE_SERVICE_ACCOUNT_JSON (raw JSON string)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TARGET_FOLDER_ID =
  process.env.MASTER_DRIVE_FOLDER_ID || '1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi';

const DRIVE_SCRIPT_URL =
  process.env.DRIVE_SCRIPT_URL ||
  'https://script.google.com/macros/s/AKfycbz6HHDxCwO8F_bNJZTbChnEWH7XFpsHiUxM0_Qt-9LENS9oBqgodk9PtstJzCPf4Viayw/exec';

let cachedCreds = null;
let cachedToken = null;
let tokenExpiresAt = 0;
let cachedDataFileId = null;
let cachedMediaFolderId = null;

function loadServiceAccount() {
  if (cachedCreds) return cachedCreds;
  try {
    if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
      cachedCreds = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
      return cachedCreds;
    }
    const keyPath = path.join(__dirname, 'service-account.json');
    if (fs.existsSync(keyPath)) {
      cachedCreds = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
      return cachedCreds;
    }
  } catch (err) {
    console.error('[DriveSync] Failed to load service account credentials:', err.message);
  }
  return null;
}

function isConfigured() {
  if (DRIVE_SCRIPT_URL) return true;
  const creds = loadServiceAccount();
  return Boolean(creds && creds.client_email && creds.private_key);
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedToken;
  }
  const creds = loadServiceAccount();
  if (!creds) throw new Error('Google Service Account not configured.');

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const jwt = `${unsigned}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || 'Failed to obtain Google OAuth token');
  }
  cachedToken = json.access_token;
  tokenExpiresAt = Date.now() + (json.expires_in || 3600) * 1000;
  return cachedToken;
}

async function ensureMediaSubfolder(token) {
  if (cachedMediaFolderId) return cachedMediaFolderId;
  const q = `mimeType='application/vnd.google-apps.folder' and name='USER DATA - media' and '${TARGET_FOLDER_ID}' in parents and trashed=false`;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const json = await res.json();
  if (json.files && json.files.length > 0) {
    cachedMediaFolderId = json.files[0].id;
    return cachedMediaFolderId;
  }
  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'USER DATA - media',
        mimeType: 'application/vnd.google-apps.folder',
        parents: [TARGET_FOLDER_ID],
      }),
    }
  );
  const created = await createRes.json();
  cachedMediaFolderId = created.id;
  return cachedMediaFolderId;
}

async function syncUserDataJson(dataObj) {
  // CRITICAL SAFETY GUARD: Never overwrite Master Google Drive with a partial/stale subset!
  if (!dataObj || !Array.isArray(dataObj.users) || dataObj.users.length < 60) {
    console.warn(`[DriveSync] BLOCKED unsafe overwrite (users=${dataObj && dataObj.users ? dataObj.users.length : 0})`);
    return false;
  }
  if (DRIVE_SCRIPT_URL) {
    try {
      const res = await fetch(DRIVE_SCRIPT_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(dataObj),
      });
      if (res.ok) {
        return true;
      }
      console.error('[DriveSync] Apps Script POST failed HTTP', res.status);
    } catch (err) {
      console.error('[DriveSync] Apps Script sync error:', err.message);
    }
    return false;
  }
  if (!isConfigured()) return false;
  try {
    const token = await getAccessToken();
    if (!cachedDataFileId) {
      const q = `name='USER DATA.json' and '${TARGET_FOLDER_ID}' in parents and trashed=false`;
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const searchJson = await searchRes.json();
      if (searchJson.files && searchJson.files.length > 0) {
        cachedDataFileId = searchJson.files[0].id;
      }
    }

    const metadata = { name: 'USER DATA.json', mimeType: 'application/json' };
    if (!cachedDataFileId) metadata.parents = [TARGET_FOLDER_ID];

    const boundary = '-------banglabooksa314159';
    const body =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(dataObj, null, 2) +
      `\r\n--${boundary}--`;

    const url = cachedDataFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${cachedDataFileId}?uploadType=multipart&fields=id&supportsAllDrives=true`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true';

    const uploadRes = await fetch(url, {
      method: cachedDataFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    const uploaded = await uploadRes.json();
    if (uploaded && uploaded.id) {
      cachedDataFileId = uploaded.id;
    }
    return true;
  } catch (err) {
    console.error('[DriveSync] Background USER DATA.json sync error:', err.message);
    return false;
  }
}

async function uploadMediaFileToDrive(localFilePath, fileName, mimeType) {
  if (!isConfigured()) return null;
  try {
    const token = await getAccessToken();
    const mediaFolderId = await ensureMediaSubfolder(token);
    const fileBuf = fs.readFileSync(localFilePath);
    const boundary = '-------banglabookmedia314159';
    const metaPart = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify({ name: fileName, parents: [mediaFolderId] }) +
        `\r\n--${boundary}\r\nContent-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`,
      'utf8'
    );
    const endPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([metaPart, fileBuf, endPart]);

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    const json = await res.json();
    if (json && json.id) {
      return {
        driveFileId: json.id,
        driveWebViewLink: json.webViewLink || `https://drive.google.com/file/d/${json.id}/view`,
      };
    }
  } catch (err) {
    console.error('[DriveSync] Media upload error:', err.message);
  }
  return null;
}

async function restoreUserDataJson() {
  if (DRIVE_SCRIPT_URL) {
    try {
      const res = await fetch(DRIVE_SCRIPT_URL, { redirect: 'follow' });
      if (!res.ok) return null;
      const json = await res.json();
      if (json && Array.isArray(json.users) && Array.isArray(json.posts) && json.users.length >= 60) {
        console.log(`[DriveSync] Restored ${json.users.length} users & ${json.posts.length} posts from Google Drive (Apps Script).`);
        return json;
      } else if (json && Array.isArray(json.users)) {
        console.warn(`[DriveSync] SKIPPED partial Drive snapshot (users=${json.users.length}) to protect local master!`);
      }
    } catch (err) {
      console.error('[DriveSync] Apps Script restore error:', err.message);
    }
    return null;
  }
  if (!isConfigured()) return null;
  try {
    const token = await getAccessToken();
    const fileId = await findDataFileId(token);
    if (!fileId) return null;
    cachedDataFileId = fileId;
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (json && Array.isArray(json.users) && Array.isArray(json.posts)) {
      console.log(`[DriveSync] Restored ${json.users.length} users & ${json.posts.length} posts from Google Drive.`);
      return json;
    }
  } catch (err) {
    console.error('[DriveSync] Restore error:', err.message);
  }
  return null;
}

module.exports = {
  isConfigured,
  syncUserDataJson,
  restoreUserDataJson,
  uploadMediaFileToDrive,
  TARGET_FOLDER_ID,
};
