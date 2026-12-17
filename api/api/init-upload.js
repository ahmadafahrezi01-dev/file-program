const SUPABASE_URL = 'https://grlwmggqyqhmfmqplaoc.supabase.co';
const SUPABASE_KEY = 'sb_publishable_36iGZTE1HTEgvteBaGlj8A_1lfJvLA9';

async function verifyAdmin(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      Authorization: authHeader,
      apikey: SUPABASE_KEY
    }
  });
  return res.ok;
}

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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const isAdmin = await verifyAdmin(req.headers.authorization);
    if (!isAdmin) {
      return res.status(401).json({ error: 'Akses ditolak. Silakan login Admin terlebih dahulu.' });
    }

    const { fileName, mimeType, fileSize } = req.body || {};
    if (!fileName) {
      return res.status(400).json({ error: 'Nama file wajib dikirim.' });
    }

    const accessToken = await getGoogleAccessToken();
    const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
    const origin = req.headers.origin || '';

    const metadata = {
      name: fileName,
      parents: folderId ? [folderId] : []
    };

    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType || 'application/pdf',
          'X-Upload-Content-Length': String(fileSize || 0),
          ...(origin ? { Origin: origin } : {})
        },
        body: JSON.stringify(metadata)
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      return res.status(500).json({ error: 'Gagal membuat sesi upload Drive: ' + errText });
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      return res.status(500).json({ error: 'Location header tidak ditemukan dari Google Drive.' });
    }

    return res.status(200).json({ uploadUrl });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
