export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function isSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  const origin = req.headers.origin;
  if (site && site !== 'same-origin') return false;
  if (!origin) return !site;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) return false;
    return url.host === req.headers.host || site === 'same-origin';
  } catch {
    return false;
  }
}

export async function readJson(req, bodyLimit = 4096) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'Content-Type을 application/json으로 지정하세요.');
  }
  if (Number(req.headers['content-length']) > bodyLimit) throw new RequestError(413, '요청 JSON의 크기 제한을 초과했습니다.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) throw new RequestError(413, '요청 JSON의 크기 제한을 초과했습니다.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, '유효한 JSON을 입력하세요.');
  }
}

export function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  }).end(JSON.stringify(data, null, 2));
}

