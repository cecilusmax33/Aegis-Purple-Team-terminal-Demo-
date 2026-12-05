import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// POST /api/verify
//   { code }  -> 200 { ok: true, token } if the certificate unlock code exists
//                in the shared store, otherwise 401 { ok: false }
//   { token } -> 200 { ok: true } if the signed token is valid and unexpired,
//                otherwise 401 { ok: false }
//
// Shared unlock contract with Aegis Terminal Academy:
//   code format AEGIS-XXXXXX-XXXXXX (normalized: trim + uppercase)
//   store key   aegis:code:<sha256hex of normalized code>
//   store value JSON { certificateId, name, issuedAt }, no expiry

const TOKEN_TTL_SECONDS = 180 * 24 * 60 * 60; // ~180 days
const MAX_FAILURES = 10;
const FAILURE_WINDOW_SECONDS = 15 * 60;

function storeConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function redis(config, command) {
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!response.ok) throw new Error('store request failed');
  const data = await response.json();
  if (data && data.error) throw new Error('store request failed');
  return data ? data.result : null;
}

// Signing secret is derived server-side from the store credential and never
// leaves the server. Rotating the store token invalidates issued tokens.
function signingKey(config) {
  return createHmac('sha256', config.token)
    .update('aegis-purple-team-demo:token-signing:v1')
    .digest();
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function issueToken(config, certificateId) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: 'aegis-graduate',
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
    ...(certificateId ? { cid: String(certificateId) } : {}),
  };
  const payloadPart = base64url(JSON.stringify(payload));
  const signature = createHmac('sha256', signingKey(config))
    .update(payloadPart)
    .digest();
  return `${payloadPart}.${base64url(signature)}`;
}

function tokenIsValid(config, token) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const expected = createHmac('sha256', signingKey(config))
    .update(parts[0])
    .digest();
  let provided;
  try {
    provided = Buffer.from(parts[1], 'base64url');
  } catch {
    return false;
  }
  if (provided.length !== expected.length) return false;
  if (!timingSafeEqual(provided, expected)) return false;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  if (!payload || payload.sub !== 'aegis-graduate') return false;
  const now = Math.floor(Date.now() / 1000);
  return typeof payload.exp === 'number' && payload.exp > now;
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  return 'unknown';
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return send(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const config = storeConfig();
  if (!config) {
    return send(res, 500, { ok: false, error: 'Access verification is unavailable.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }
  if (!body || typeof body !== 'object') {
    return send(res, 400, { ok: false, error: 'Invalid request.' });
  }

  const failKey = `aegis:verify:fail:${createHash('sha256').update(clientIp(req)).digest('hex')}`;

  try {
    const failures = Number(await redis(config, ['GET', failKey])) || 0;
    if (failures >= MAX_FAILURES) {
      return send(res, 429, {
        ok: false,
        error: 'Too many failed attempts. Please wait a few minutes and try again.',
      });
    }

    const recordFailure = async () => {
      const count = Number(await redis(config, ['INCR', failKey])) || 0;
      if (count === 1) {
        await redis(config, ['EXPIRE', failKey, String(FAILURE_WINDOW_SECONDS)]);
      }
    };

    // Returning graduate: validate the signed token.
    if (typeof body.token === 'string' && body.token) {
      if (tokenIsValid(config, body.token)) {
        return send(res, 200, { ok: true });
      }
      await recordFailure();
      return send(res, 401, { ok: false });
    }

    // Certificate unlock code.
    if (typeof body.code !== 'string' || !body.code.trim()) {
      return send(res, 400, { ok: false, error: 'Enter your access code.' });
    }
    const normalized = body.code.trim().toUpperCase();
    const hash = createHash('sha256').update(normalized).digest('hex');
    const stored = await redis(config, ['GET', `aegis:code:${hash}`]);
    if (!stored) {
      await recordFailure();
      return send(res, 401, { ok: false });
    }

    let certificateId;
    try {
      const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored;
      certificateId = parsed && parsed.certificateId;
    } catch {
      certificateId = undefined;
    }

    // Successful unlock clears the failure counter for this client.
    try {
      await redis(config, ['DEL', failKey]);
    } catch {
      // Non-fatal: the code was valid either way.
    }

    return send(res, 200, { ok: true, token: issueToken(config, certificateId) });
  } catch {
    return send(res, 500, { ok: false, error: 'Access verification is unavailable.' });
  }
}
