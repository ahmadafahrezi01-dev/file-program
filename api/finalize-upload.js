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
      return res.status(401).json({ error: 'Akses ditolak.' });
    }

    const { fileId } = req.body || {};
    if (!fileId) {
      return res.status(400).json({ error: 'fileId wajib dikirim.' });
    }

    const accessToken = await getGoogleAccessToken();

    // Izinkan file dibuka oleh siapa saja yang memiliki link (read-only)
    await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone'
      })
    });

    const driveUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view?usp=sharing`;
    return res.status(200).json({ fileId, driveUrl });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
