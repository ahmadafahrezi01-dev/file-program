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

async function ensureRootFolders(accessToken, rootId) {
  const existing = await listChildren(accessToken, rootId);
  const targets = ['Program 1', 'Program 2', 'Program 3', 'Program 4', 'Admin'];
  const result = {};
  const protectedIds = [];

  for (const name of targets) {
    const folder = await findOrCreateFolder(accessToken, rootId, existing, name);
    result[name] = folder;
    protectedIds.push(folder.id);
  }

  // Pastikan subfolder DIPA dan Tagihan ada di dalam folder Admin
  const adminFolder = result['Admin'];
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
    const rootId = process.env.GOOGLE_DRIVE_FOLDER_ID;
    if (!rootId) throw new Error('GOOGLE_DRIVE_FOLDER_ID belum diatur di Vercel.');

    const accessToken = await getGoogleAccessToken();
    const { folderId, mode } = req.query;

    if (mode === 'roots') {
      const { roots, protectedIds } = await ensureRootFolders(accessToken, rootId);
      return res.status(200).json({ roots, protectedIds });
    }

    const targetId = folderId || rootId;
    const files = await listChildren(accessToken, targetId);
    return res.status(200).json({ folderId: targetId, files });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
