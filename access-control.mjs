import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { isSameOrigin, readJson, RequestError, sendJson } from './provisioning-http.mjs';

const stretch = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const windowMs = 10 * 60 * 1000;
const saltSize = 16;
const digestSize = 32;
const defaultSessionMinutes = 480;
const usernameFormat = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const roles = new Set(['viewer', 'operator']);
const sessionTokenFormat = /^[a-zA-Z0-9_-]{43}$/;
const readMethods = new Set(['GET', 'HEAD']);
const maxSessions = 256;
const maxBuckets = 1024;
const accessRoutes = {
  '/api/session': 'GET',
  '/api/login': 'POST',
  '/api/logout': 'POST',
};

function validObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key));
}

function decode(value, size) {
  if (typeof value !== 'string') return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value ? bytes : null;
}

function parseHash(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return null;
  const salt = decode(parts[1], saltSize);
  const digest = decode(parts[2], digestSize);
  return salt && digest ? { salt, digest } : null;
}

export async function createPasswordHash(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password) > 1024 || [...password].length < 12) {
    throw new Error('비밀번호는 12자 이상, UTF-8 기준 1024바이트 이하여야 합니다.');
  }
  const salt = randomBytes(saltSize);
  const digest = await stretch(password, salt, digestSize, scryptOptions);
  return 'scrypt$' + salt.toString('base64url') + '$' + digest.toString('base64url');
}

async function readConfig(path, allowInsecureCookies) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  let config;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 16384 || (stat.mode & 0o077) !== 0) {
      throw new Error('접근 설정은 소유자만 읽을 수 있는 일반 JSON 파일이어야 합니다 (최대 16 KiB).');
    }
    try {
      config = JSON.parse(await file.readFile('utf8'));
    } catch {
      throw new Error('접근 설정 JSON의 형식이 잘못되었습니다.');
    }
  } finally {
    await file.close();
  }
  if (!validObject(config, ['version', 'secureCookies', 'sessionMinutes', 'users']) || config.version !== 1) {
    throw new Error('접근 설정 JSON의 버전 또는 항목을 확인하세요.');
  }
  const secureCookies = config.secureCookies ?? true;
  const sessionMinutes = config.sessionMinutes ?? defaultSessionMinutes;
  if ((Object.hasOwn(config, 'secureCookies') && typeof config.secureCookies !== 'boolean') ||
      (Object.hasOwn(config, 'sessionMinutes') && !Number.isInteger(config.sessionMinutes)) ||
      sessionMinutes < 15 || sessionMinutes > 720) {
    throw new Error('Secure 쿠키 설정과 15–720분 범위의 세션 유효 시간을 확인하세요.');
  }
  if (!secureCookies && !allowInsecureCookies) {
    throw new Error('Secure 쿠키를 끄는 설정은 루프백 HTTP에서만 사용할 수 있습니다.');
  }
  if (!Array.isArray(config.users) || config.users.length < 1 || config.users.length > 32) {
    throw new Error('접근 설정에는 최소 1개, 최대 32개 계정이 필요합니다.');
  }
  const users = new Map();
  for (const item of config.users) {
    if (!validObject(item, ['username', 'role', 'passwordHash']) ||
        typeof item.username !== 'string' || !usernameFormat.test(item.username) ||
        !roles.has(item.role) || users.has(item.username)) {
      throw new Error('접근 설정의 계정 이름, 중복 또는 역할을 확인하세요.');
    }
    const pair = parseHash(item.passwordHash);
    if (!pair) throw new Error('접근 설정의 scrypt 비밀번호 해시 형식을 확인하세요.');
    users.set(item.username, { username: item.username, role: item.role, ...pair });
  }
  return { secureCookies, sessionMinutes, users };
}

function requireOrigin(req) {
  if (typeof req.headers.origin !== 'string' || !isSameOrigin(req)) {
    throw new RequestError(403, '같은 출처의 IN-NetDeck 화면에서 요청하세요.');
  }
}

function sessionKey(token) {
  return createHash('sha256').update(token).digest('base64url');
}

function cookieToken(req, cookieName) {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string') return null;
  for (const pair of raw.split(';')) {
    const cookie = pair.trim();
    if (!cookie.startsWith(cookieName + '=')) continue;
    const token = cookie.slice(cookieName.length + 1);
    return sessionTokenFormat.test(token) ? token : null;
  }
  return null;
}

function consumeLimit(map, key, now, max) {
  let item = map.get(key);
  if (!item || item.until <= now) {
    if (map.size >= maxBuckets && !map.has(key)) map.delete(map.keys().next().value);
    item = { count: 0, until: now + windowMs };
    map.set(key, item);
  }
  if (item.count >= max) return Math.max(1, Math.ceil((item.until - now) / 1000));
  item.count += 1;
  return 0;
}

export async function createAccessControl({ configPath, allowInsecureCookies = false, now = Date.now } = {}) {
  const config = configPath === undefined ? null : await readConfig(configPath, allowInsecureCookies);
  const enabled = Boolean(config);
  const cookieName = config?.secureCookies ? '__Host-netdeck' : 'netdeck_dev_session';
  const sessions = new Map();
  const accounts = new Map();
  const addresses = new Map();
  const anonymous = { enabled, authenticated: false, user: null };
  const dummy = { salt: randomBytes(saltSize), digest: randomBytes(digestSize) };
  let hashesInFlight = 0;

  function session(req) {
    if (!enabled) return anonymous;
    const token = cookieToken(req, cookieName);
    if (!token) return anonymous;
    const key = sessionKey(token);
    const item = sessions.get(key);
    if (!item) return anonymous;
    if (item.expiresAt <= now()) {
      sessions.delete(key);
      return anonymous;
    }
    return { enabled, authenticated: true, user: item.user };
  }

  function cookie(value, seconds) {
    return cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + seconds +
      (config.secureCookies ? '; Secure' : '');
  }

  function revoke(req) {
    const oldToken = cookieToken(req, cookieName);
    if (oldToken) sessions.delete(sessionKey(oldToken));
  }

  function authorize(req) {
    if (!enabled) return null;
    const current = session(req);
    if (!current.authenticated) throw new RequestError(401, '로그인이 필요합니다.');
    if (!readMethods.has(req.method)) {
      if (current.user.role !== 'operator') throw new RequestError(403, '운영자만 설정이나 개통 상태를 변경할 수 있습니다.');
      requireOrigin(req);
    }
    return current.user;
  }

  async function login(req, res) {
    requireOrigin(req);
    const input = await readJson(req, 8192);
    if (!validObject(input, ['username', 'password']) || typeof input.username !== 'string' ||
        !usernameFormat.test(input.username.toLowerCase()) || typeof input.password !== 'string' ||
        !input.password.length || Buffer.byteLength(input.password) > 1024) {
      throw new RequestError(400, '계정 이름과 비밀번호를 확인하세요.');
    }
    const timestamp = now();
    const username = input.username.toLowerCase();
    const address = req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? 'unknown';
    const wait = hashesInFlight >= 2 ? 1 :
      consumeLimit(addresses, address, timestamp, 40) || consumeLimit(accounts, username, timestamp, 5);
    if (wait) {
      sendJson(res, 429, { error: '로그인 시도가 많습니다. 잠시 후 다시 시도하세요.' }, { 'Retry-After': String(wait) });
      return;
    }
    const account = config.users.get(username);
    const { salt, digest } = account ?? dummy;
    hashesInFlight += 1;
    let match;
    try {
      const computed = await stretch(input.password, salt, digestSize, scryptOptions);
      match = timingSafeEqual(computed, digest);
    } finally {
      hashesInFlight -= 1;
    }
    if (!match || !account) throw new RequestError(401, '계정 이름 또는 비밀번호가 일치하지 않습니다.');
    accounts.delete(username);
    revoke(req);
    for (const [key, item] of sessions) {
      if (item.expiresAt <= timestamp) sessions.delete(key);
    }
    if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString('base64url');
    const user = { username, role: account.role };
    const seconds = config.sessionMinutes * 60;
    sessions.set(sessionKey(token), { user, expiresAt: now() + seconds * 1000 });
    sendJson(res, 200, { enabled, authenticated: true, user }, { 'Set-Cookie': cookie(token, seconds) });
  }

  async function handle(req, res, path) {
    if (!Object.hasOwn(accessRoutes, path)) return false;
    const method = accessRoutes[path];
    if (req.method !== method) {
      req.resume();
      sendJson(res, 405, { error: '지원하지 않는 요청 방식입니다.' }, { Allow: method });
      return true;
    }
    if (path === '/api/session') sendJson(res, 200, session(req));
    else {
      if (!enabled) throw new RequestError(404, '이 실행 환경은 앱 로그인을 사용하지 않습니다.');
      if (path === '/api/login') await login(req, res);
      else {
        requireOrigin(req);
        const input = await readJson(req, 1024);
        if (!validObject(input, [])) throw new RequestError(400, '로그아웃 요청의 JSON 항목을 확인하세요.');
        revoke(req);
        sendJson(res, 200, anonymous, { 'Set-Cookie': cookie('', 0) });
      }
    }
    return true;
  }

  return { enabled, handle, authorize, session };
}
