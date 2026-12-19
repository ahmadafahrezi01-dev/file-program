async function getGoogleAccessToken() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Gagal mendapatkan access token Google.');
  }
  return data.access_token;
}

async function listChildren(accessToken, parentId) {
  const q = encodeURIComponent(`'${parentId}' in parents and trashed = false`);
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=1000&orderBy=folder,name`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Gagal membaca folder Google Drive.');
  return data.files || [];
}

async function getFolderById(accessToken, id, displayName) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,webViewLink`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Folder "${displayName}" (${id}) tidak dapat diakses: ${data.error?.message || res.status}`);
  }
  return { ...data, name: displayName };
}

async function findOrCreateFolder(accessToken, parentId, existing, name) {
  const found = existing.find(
    (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name.toUpperCase() === name.toUpperCase()
  );
  if (found) return found;

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId]
    })
  });
  const created = await createRes.json();
  if (!createRes.ok) throw new Error(created.error?.message || `Gagal membuat folder ${name}`);
  return created;
}

async function ensureRootFolders(accessToken, legacyRootId) {
  const result = {};
  const protectedIds = [];

  const programMap = [
    { name: 'Program 1', id: process.env.FOLDER_ID_PROGRAM_1 },
    { name: 'Program 2', id: process.env.FOLDER_ID_PROGRAM_2 },
    { name: 'Program 3', id: process.env.FOLDER_ID_PROGRAM_3 },
    { name: 'Program 4', id: process.env.FOLDER_ID_PROGRAM_4 }
  ];

  let legacyChildren = null;
  const getLegacyChildren = async () => {
    if (!legacyChildren) {
      if (!legacyRootId) throw new Error('GOOGLE_DRIVE_FOLDER_ID belum diatur di Vercel.');
      legacyChildren = await listChildren(accessToken, legacyRootId);
    }
    return legacyChildren;
  };

  for (const p of programMap) {
    let folder;
    if (p.id) {
      folder = await getFolderById(accessToken, p.id.trim(), p.name);
    } else {
      const existing = await getLegacyChildren();
      folder = await findOrCreateFolder(accessToken, legacyRootId, existing, p.name);
    }
    result[p.name] = folder;
    protectedIds.push(folder.id);
  }

  // Folder Admin tetap menggunakan GOOGLE_DRIVE_FOLDER_ID saat ini
  let adminFolder;
  if (process.env.FOLDER_ID_ADMIN) {
    adminFolder = await getFolderById(accessToken, process.env.FOLDER_ID_ADMIN.trim(), 'Admin');
  } else {
    const existing = await getLegacyChildren();
    adminFolder = await findOrCreateFolder(accessToken, legacyRootId, existing, 'Admin');
  }
  result['Admin'] = adminFolder;
  protectedIds.push(adminFolder.id);

  // Pastikan subfolder DIPA dan Tagihan ada di dalam Admin
  const adminExisting = await listChildren(accessToken, adminFolder.id);
  for (const subName of ['DIPA', 'Tagihan']) {
    const subFolder = await findOrCreateFolder(accessToken, adminFolder.id, adminExisting, subName);
    protectedIds.push(subFolder.id);
  }

  return { roots: result, protectedIds };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const legacyRootId = process.env.GOOGLE_DRIVE_FOLDER_ID;
    const accessToken = await getGoogleAccessToken();
    const { folderId, mode } = req.query;

    if (mode === 'roots') {
      const { roots, protectedIds } = await ensureRootFolders(accessToken, legacyRootId);
      return res.status(200).json({ roots, protectedIds });
    }

    const targetId = folderId || legacyRootId;
    if (!targetId) throw new Error('folderId tidak ditemukan.');
    const files = await listChildren(accessToken, targetId);
    return res.status(200).json({ folderId: targetId, files });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
