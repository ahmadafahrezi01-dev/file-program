export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method tidak diizinkan' });
  }

  try {
    const { id } = req.body || {};
    if (!id) {
      return res.status(400).json({ error: 'ID file/folder wajib diisi' });
    }

    // Ambil access token baru menggunakan refresh token
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
        grant_type: 'refresh_token',
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      return res.status(500).json({ error: 'Gagal mendapatkan access token', detail: tokenData });
    }

    // Pindahkan ke Trash (lebih aman daripada hapus permanen)
    const driveRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    });

    if (!driveRes.ok) {
      const errData = await driveRes.json().catch(() => ({}));
      return res.status(driveRes.status).json({ error: 'Gagal menghapus di Google Drive', detail: errData });
    }

    return res.status(200).json({ success: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
