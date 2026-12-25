// Dual Google Drive API v3 Client for BANGLA BOOK
// 1. Master Drive ("BANGLA BOOK - All Users"): stores ALL users' data & media
// 2. Personal User Drive ("BANGLA BOOK - My Data"): stores the connected user's OWN data & media

// Full drive scope allows saving directly into an existing shared/owned folder ID
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const MASTER_TARGET_FOLDER_ID = '1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi';
const MASTER_TARGET_FOLDER_URL =
  'https://drive.google.com/drive/folders/1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi?usp=sharing';

class DriveSlot {
  constructor(slotName, rootFolderName, dataFileName, fixedRootFolderId = null) {
    this.slotName = slotName;
    this.rootFolderName = rootFolderName;
    this.dataFileName = dataFileName;
    this.fixedRootFolderId = fixedRootFolderId;
    this.accessToken = null;
    this.rootFolderId = fixedRootFolderId || null;
    this.mediaFolderId = null;
    this.dataFileId = null;
    this.folderUrl = fixedRootFolderId
      ? `https://drive.google.com/drive/folders/${fixedRootFolderId}`
      : '';
  }

  isConnected() {
    return Boolean(this.accessToken);
  }

  disconnect() {
    this.accessToken = null;
    this.rootFolderId = null;
    this.mediaFolderId = null;
    this.dataFileId = null;
    this.folderUrl = '';
  }

  async driveFetch(url, options = {}) {
    if (!this.accessToken) throw new Error(`Not connected to ${this.slotName} Google Drive.`);
    const headers = Object.assign(
      { Authorization: `Bearer ${this.accessToken}` },
      options.headers || {}
    );
    const res = await fetch(url, Object.assign({}, options, { headers }));
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google Drive API error (${res.status}): ${txt}`);
    }
    return res;
  }

  async findOrCreateFolder(name, parentId = null) {
    let q = `mimeType='application/vnd.google-apps.folder' and name='${name}' and trashed=false`;
    if (parentId) q += ` and '${parentId}' in parents`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
    const res = await this.driveFetch(searchUrl);
    const json = await res.json();
    if (json.files && json.files.length > 0) return json.files[0].id;

    const metadata = { name, mimeType: 'application/vnd.google-apps.folder' };
    if (parentId) metadata.parents = [parentId];

    const createRes = await this.driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
    const created = await createRes.json();
    return created.id;
  }

  async ensureFolders() {
    if (this.fixedRootFolderId) {
      this.rootFolderId = this.fixedRootFolderId;
    } else {
      this.rootFolderId = await this.findOrCreateFolder(this.rootFolderName);
    }
    this.mediaFolderId = await this.findOrCreateFolder('USER DATA - media', this.rootFolderId);
    this.folderUrl = `https://drive.google.com/drive/folders/${this.rootFolderId}`;

    const q = `name='${this.dataFileName}' and '${this.rootFolderId}' in parents and trashed=false`;
    const res = await this.driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`
    );
    const json = await res.json();
    if (json.files && json.files.length > 0) {
      this.dataFileId = json.files[0].id;
    }
  }

  async syncJson(dataObj) {
    if (!this.isConnected()) return null;
    if (!this.rootFolderId) await this.ensureFolders();

    const metadata = { name: this.dataFileName, mimeType: 'application/json' };
    if (!this.dataFileId) metadata.parents = [this.rootFolderId];

    const boundary = '-------banglabookdual314159';
    const body =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(dataObj, null, 2) +
      `\r\n--${boundary}--`;

    const url = this.dataFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${this.dataFileId}?uploadType=multipart&fields=id,webViewLink`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink';

    const res = await this.driveFetch(url, {
      method: this.dataFileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    const result = await res.json();
    this.dataFileId = result.id;
    return result;
  }

  async loadJson() {
    if (!this.isConnected()) throw new Error(`Connect ${this.slotName} Google Drive first.`);
    if (!this.rootFolderId) await this.ensureFolders();
    if (!this.dataFileId) return null;

    const res = await this.driveFetch(
      `https://www.googleapis.com/drive/v3/files/${this.dataFileId}?alt=media`
    );
    return await res.json();
  }

  async uploadMediaFile(file) {
    if (!this.isConnected()) return null;
    if (!this.mediaFolderId) await this.ensureFolders();

    const metadata = { name: `${Date.now()}-${file.name}`, parents: [this.mediaFolderId] };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', file);

    const res = await this.driveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
      { method: 'POST', body: form }
    );
    const uploaded = await res.json();
    return {
      driveFileId: uploaded.id,
      driveWebViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    };
  }
}

class DualBanglaBookDrive {
  constructor() {
    this.clientId = localStorage.getItem('bb_google_client_id') || '';
    this.gisLoaded = false;
    this.master = new DriveSlot(
      'Master All-Users (USER DATA)',
      'USER DATA',
      'USER DATA.json',
      MASTER_TARGET_FOLDER_ID
    );
    this.master.folderUrl = MASTER_TARGET_FOLDER_URL;
    this.personalSlots = {}; // keyed by userId
  }

  setClientId(id) {
    this.clientId = (id || '').trim();
    localStorage.setItem('bb_google_client_id', this.clientId);
  }

  getPersonalSlot(userId, username = 'user') {
    if (!this.personalSlots[userId]) {
      const clean = (username || userId).replace(/[^a-zA-Z0-9_-]/g, '');
      this.personalSlots[userId] = new DriveSlot(
        `Personal (${username})`,
        `BANGLA BOOK - ${clean}`,
        `banglabook-${clean}.json`
      );
    }
    return this.personalSlots[userId];
  }

  async loadGisScript() {
    if (this.gisLoaded || (window.google && window.google.accounts)) {
      this.gisLoaded = true;
      return;
    }
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        this.gisLoaded = true;
        resolve();
      };
      script.onerror = () =>
        reject(new Error('Could not load Google Identity Services. Check internet connection.'));
      document.head.appendChild(script);
    });
  }

  async requestToken() {
    if (!this.clientId) {
      throw new Error('Please enter your Google OAuth Client ID first.');
    }
    await this.loadGisScript();
    return await new Promise((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp.error) reject(new Error(resp.error_description || resp.error));
          else resolve(resp.access_token);
        },
      });
      tokenClient.requestAccessToken({ prompt: 'select_account consent' });
    });
  }

  async connectMaster() {
    const token = await this.requestToken();
    this.master.accessToken = token;
    await this.master.ensureFolders();
    return { folderUrl: this.master.folderUrl };
  }

  async connectPersonal(userId, username) {
    const slot = this.getPersonalSlot(userId, username);
    const token = await this.requestToken();
    slot.accessToken = token;
    await slot.ensureFolders();
    return { folderUrl: slot.folderUrl };
  }
}

window.banglaBookDrive = new DualBanglaBookDrive();
