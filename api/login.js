import crypto from 'crypto';

function signToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { password } = req.body || {};
    if (!password || !String(password).trim()) {
      return res.status(400).json({ error: 'MASUKKAN KODE AKSES' });
    }

    const secret = process.env.AUTH_SECRET;
    if (!secret) {
      return res.status(500).json({ error: 'AUTH_SECRET belum diatur di Vercel.' });
    }

    const roles = [
      { role: 'Program 1', pass: process.env.PASS_PROGRAM_1 },
      { role: 'Program 2', pass: process.env.PASS_PROGRAM_2 },
      { role: 'Program 3', pass: process.env.PASS_PROGRAM_3 },
      { role: 'Program 4', pass: process.env.PASS_PROGRAM_4 },
      { role: 'Admin',     pass: process.env.PASS_ADMIN }
    ];

    const matched = roles.filter((r) => r.pass && r.pass === String(password).trim());
    if (matched.length === 0) {
      return res.status(401).json({ error: 'KODE AKSES SALAH' });
    }

    const allowedRoles = matched.map((r) => r.role);
    const roleLabel = allowedRoles.join(', ');

    const exp = Date.now() + 12 * 60 * 60 * 1000; // berlaku 12 jam
    const token = signToken({ roles: allowedRoles, role: roleLabel, exp }, secret);

    return res.status(200).json({
      token,
      roles: allowedRoles,
      role: roleLabel,
      exp
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
