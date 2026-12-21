import crypto from 'crypto';

function verifyToken(authHeader) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET belum diatur di Vercel.');
  const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || !token.includes('.')) return null;

  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  if (sig !== expected) return null;

  const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  if (!payload.exp || Date.now() > payload.exp) return null;
  return payload;
}

async function getAccessToken(refreshToken) {
  const cleanToken = (refreshToken || '').trim();
  if (!cleanToken) return null;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: (process.env.GOOGLE_CLIENT_ID || '').trim(),
      client_secret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
      refresh_token: cleanToken,
      grant_type: 'refresh_token',
    }),
  });

  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    return null;
  }
  return tokenData.access_token;
}

async function getRoleRootId(accessToken, role) {
  const envMap = {
    'Program 1': process.env.FOLDER_ID_PROGRAM_1,
    'Program 2': process.env.FOLDER_ID_PROGRAM_2,
    'Program 3': process.env.FOLDER_ID_PROGRAM_3,
    'Program 4': process.env.FOLDER_ID_PROGRAM_4,
    'Admin': process.env.FOLDER_ID_ADMIN
  };
  if (envMap[role]) return envMap[role].trim();

  const legacyRootId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!legacyRootId) return null;
  const q = encodeURIComponent(`'${legacyRootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=100`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json();
  const found = (data.files || []).find((f) => f.name.toUpperCase() === role.toUpperCase());
  return found ? found.id : null;
}

async function isInsideRoot(accessToken, itemId, rootId) {
  let current = itemId;
  for (let i = 0; i < 15; i++) {
    if (!current) return false;
    if (current === rootId) return true;
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(current)}?fields=id,parents`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) return false;
    const data = await res.json();
    current = (data.parents && data.parents[0]) || null;
  }
  return false;
}

async function trashFile(accessToken, id) {
  return fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ trashed: true }),
  });
}

async function removeFileFromParents(accessToken, id) {
  const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=parents`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metaRes.ok) return metaRes;

  const meta = await metaRes.json().catch(() => ({}));
  const parents = meta.parents || [];
  if (parents.length === 0) return metaRes;

  const removeParents = encodeURIComponent(parents.join(','));
  return fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?removeParents=${removeParents}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method tidak diizinkan' });
  }

  try {
    const user = verifyToken(req.headers.authorization);
    if (!user) return res.status(401).json({ error: 'Silakan login terlebih dahulu.' });

    const { id } = req.body || {};
    if (!id) {
      return res.status(400).json({ error: 'ID file/folder wajib diisi' });
    }

    const accessToken = await getAccessToken(process.env.GOOGLE_REFRESH_TOKEN);
    if (!accessToken) {
      return res.status(500).json({ error: 'Gagal mendapatkan access token utama.' });
    }

    const allowedRoles = Array.isArray(user.roles) ? user.roles : (user.role ? [user.role] : []);
    const isAdmin =
      user.isAdmin === true ||
      allowedRoles.some((r) => String(r).toUpperCase().includes('ADMIN')) ||
      String(user.role || '').toUpperCase().includes('ADMIN') ||
      String(user.username || '').toUpperCase().includes('ADMIN');

    let hasAccess = false;
    for (const r of allowedRoles) {
      const rootId = await getRoleRootId(accessToken, r);
      if (!rootId || id === rootId) continue;
      if (await isInsideRoot(accessToken, id, rootId)) {
        hasAccess = true;
        break;
      }
    }

    if (!hasAccess) {
      return res.status(403).json({
        error: `Akses ditolak. Akun Anda hanya boleh menghapus isi folder: ${allowedRoles.join(', ')}.`
      });
    }

    // 1. Coba hapus (pindah ke Sampah) memakai token utama (databasesikeu7@gmail.com)
    let driveRes = await trashFile(accessToken, id);
    if (driveRes.ok) {
      return res.status(200).json({ success: true, id, method: 'trashed' });
    }

    const debug = {
      isAdmin,
      allowedRoles,
      hasLegacyEnv: Boolean((process.env.GOOGLE_REFRESH_TOKEN_LEGACY || '').trim()),
      legacyTokenOk: false,
      legacyStatus: null,
      legacyError: null,
      detachStatus: null,
      detachError: null,
    };

    // 2. Jika gagal karena bukan pemilik file (403) dan user adalah Admin
    if (driveRes.status === 403 && isAdmin) {
      // 2a. Coba pakai token lama (GOOGLE_REFRESH_TOKEN_LEGACY) agar benar-benar masuk Sampah
      if (debug.hasLegacyEnv) {
        const legacyToken = await getAccessToken(process.env.GOOGLE_REFRESH_TOKEN_LEGACY);
        debug.legacyTokenOk = Boolean(legacyToken);
        if (legacyToken) {
          const legacyRes = await trashFile(legacyToken, id);
          debug.legacyStatus = legacyRes.status;
          if (legacyRes.ok) {
            return res.status(200).json({ success: true, id, method: 'trashed_legacy' });
          }
          debug.legacyError = await legacyRes.json().catch(() => ({}));
        }
      }

      // 2b. Fallback tanpa token tambahan: lepas file dari folder agar hilang dari KOPI
      const detachRes = await removeFileFromParents(accessToken, id);
      debug.detachStatus = detachRes.status;
      if (detachRes.ok) {
        return res.status(200).json({ success: true, id, method: 'detached_from_folder' });
      }
      debug.detachError = await detachRes.json().catch(() => ({}));
    }

    const errData = await driveRes.json().catch(() => ({}));
    return res.status(driveRes.status).json({
      error: 'Gagal menghapus di Google Drive',
      detail: errData,
      debug,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
