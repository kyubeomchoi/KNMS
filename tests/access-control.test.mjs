import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAccessControl, createPasswordHash } from '../access-control.mjs';
import { RequestError, sendJson } from '../provisioning-http.mjs';

const viewerPassword = 'Viewer-fixture-private-' + randomBytes(12).toString('hex');
const operatorPassword = 'Operator-fixture-private-' + randomBytes(12).toString('hex');

async function setupConfig(t, override) {
  const dir = await mkdtemp(join(tmpdir(), 'netdeck-access-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'access.json');
  const users = await Promise.all([
    ['viewer', viewerPassword],
    ['operator', operatorPassword],
  ].map(async ([role, password]) => ({ username: role, role, passwordHash: await createPasswordHash(password) })));
  const write = options => writeFile(path, JSON.stringify({ version: 1, users, ...override, ...options }), { mode: 0o600 });
  await write();
  return { path, users, write };
}

async function startHttp(t, access) {
  const server = createServer(async (req, res) => {
    try {
      if (await access.handle(req, res, req.url)) return;
      const user = access.authorize(req);
      sendJson(res, 200, { user });
    } catch (error) {
      req.resume();
      sendJson(res, error instanceof RequestError ? error.status : 500, { error: error.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  return async (path, { method = 'GET', body, headers, token } = {}) => {
    const response = await fetch(origin + path, {
      method, signal: AbortSignal.timeout(3000),
      headers: {
        ...(method === 'GET' || method === 'HEAD' ? {} : { Origin: origin }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Cookie: token } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, headers: response.headers, body: method === 'HEAD' ? null : await response.json() };
  };
}

function expectStatus(response, status) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}

function sessionCookie(response, secure = true) {
  const value = response.headers.get('set-cookie');
  assert.match(value, secure ? /^__Host-netdeck=[A-Za-z0-9_-]{43};/ : /^netdeck_dev_session=[A-Za-z0-9_-]{43};/);
  assert.match(value, /; HttpOnly; SameSite=Strict;/);
  assert.match(value, /; Path=\//);
  assert.equal(/; Secure(?:;|$)/.test(value), secure);
  assert.doesNotMatch(value, /; Domain=/i);
  return value.split(';', 1)[0];
}

test('disabled mode has no implicit credentials and preserves existing LAB access', { timeout: 10000 }, async t => {
  const access = await createAccessControl();
  assert.equal(access.enabled, false);
  const request = await startHttp(t, access);
  expectStatus(await request('/api/read'), 200);
  expectStatus(await request('/api/actions', { method: 'POST', body: {} }), 200);
  assert.deepEqual(expectStatus(await request('/api/session'), 200), { enabled: false, authenticated: false, user: null });
  expectStatus(await request('/api/login', { method: 'POST', body: { username: 'admin', password: 'defaultPassword' } }), 404);
});

test('access config rejects ambiguous accounts, unsupported hashes and unsafe local modes', { timeout: 10000 }, async t => {
  const { path, users, write } = await setupConfig(t);
  await chmod(path, 0o644);
  await assert.rejects(createAccessControl({ configPath: path }), /소유자만/);
  await chmod(path, 0o600);
  await write({ users: [users[0], users[0]] });
  await assert.rejects(createAccessControl({ configPath: path }), /중복/);
  await write({ users: [{ ...users[0], passwordHash: 'not-a-hash' }] });
  await assert.rejects(createAccessControl({ configPath: path }), /scrypt/);
  await write({ secureCookies: false });
  await assert.rejects(createAccessControl({ configPath: path }), /루프백/);
  const local = await startHttp(t, await createAccessControl({ configPath: path, allowInsecureCookies: true }));
  const loggedIn = await local('/api/login', { method: 'POST', body: { username: 'operator', password: operatorPassword } });
  expectStatus(loggedIn, 200);
  sessionCookie(loggedIn, false);
  await assert.rejects(createAccessControl({ configPath: path + '.missing' }), { code: 'ENOENT' });
});

test('role policy protects reads and writes and revokes opaque cookie sessions', { timeout: 10000 }, async t => {
  let now = Date.now();
  const { path } = await setupConfig(t, { sessionMinutes: 15 });
  const access = await createAccessControl({ configPath: path, now: () => now });
  const request = await startHttp(t, access);
  expectStatus(await request('/api/read'), 401);
  expectStatus(await request('/api/actions', { method: 'POST', body: {} }), 401);
  expectStatus(await request('/api/read', { token: '__Host-netdeck=' + randomBytes(32).toString('base64url') }), 401);

  const viewer = { username: 'Viewer', password: viewerPassword };
  const cross = await request('/api/login', { method: 'POST', body: viewer, headers: { Origin: 'https://outside.test.invalid', 'Sec-Fetch-Site': 'cross-site' } });
  expectStatus(cross, 403);
  assert.equal(cross.headers.has('access-control-allow-origin'), false);
  expectStatus(await request('/api/login', { method: 'POST', body: viewer, headers: { 'Content-Type': 'text/plain' } }), 415);
  const viewerLogin = await request('/api/login', { method: 'POST', body: viewer });
  assert.deepEqual(expectStatus(viewerLogin, 200).user, { username: 'viewer', role: 'viewer' });
  assert.match(viewerLogin.headers.get('set-cookie'), /Max-Age=900/);
  const viewerToken = sessionCookie(viewerLogin);
  expectStatus(await request('/api/read', { token: viewerToken }), 200);
  expectStatus(await request('/api/read', { method: 'HEAD', token: viewerToken }), 200);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    expectStatus(await request('/api/actions', { method, body: {}, token: viewerToken }), 403);
  }

  const operator = { username: 'operator', password: operatorPassword };
  const operatorLogin = await request('/api/login', { method: 'POST', body: operator });
  assert.deepEqual(expectStatus(operatorLogin, 200).user, { username: 'operator', role: 'operator' });
  const operatorToken = sessionCookie(operatorLogin);
  expectStatus(await request('/api/actions', { method: 'POST', body: {}, token: operatorToken }), 200);
  expectStatus(await request('/api/actions', { method: 'POST', body: {}, token: operatorToken, headers: { Origin: 'https://outside.test.invalid' } }), 403);
  assert.equal(expectStatus(await request('/api/session', { token: operatorToken }), 200).authenticated, true);
  const other = await startHttp(t, await createAccessControl({ configPath: path }));
  expectStatus(await other('/api/read', { token: operatorToken }), 401);

  const rotated = await request('/api/login', { method: 'POST', body: operator, token: operatorToken });
  const newerToken = sessionCookie(rotated);
  assert.notEqual(newerToken, operatorToken);
  expectStatus(await request('/api/read', { token: operatorToken }), 401);

  expectStatus(await request('/api/logout', { method: 'POST', body: {}, token: newerToken, headers: { Origin: 'https://outside.test.invalid' } }), 403);
  expectStatus(await request('/api/read', { token: newerToken }), 200);
  const logout = await request('/api/logout', { method: 'POST', body: {}, token: newerToken });
  assert.equal(expectStatus(logout, 200).authenticated, false);
  assert.match(logout.headers.get('set-cookie'), /^__Host-netdeck=;.*Max-Age=0; Secure$/);
  expectStatus(await request('/api/read', { token: newerToken }), 401);

  now += 15 * 60 * 1000;
  assert.equal(expectStatus(await request('/api/session', { token: viewerToken }), 200).authenticated, false);
  expectStatus(await request('/api/read', { token: viewerToken }), 401);
});

test('failed credentials return one generic result and enforce an absolute retry window', { timeout: 10000 }, async t => {
  let now = Date.now();
  const { path } = await setupConfig(t);
  const request = await startHttp(t, await createAccessControl({ configPath: path, now: () => now }));
  const login = body => request('/api/login', { method: 'POST', body });
  const unknown = expectStatus(await login({ username: 'unknown-person', password: 'wrong-password' }), 401);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.deepEqual(expectStatus(await login({ username: 'operator', password: 'wrong-password' }), 401), unknown);
  }
  const valid = { username: 'operator', password: operatorPassword };
  const limited = await login(valid);
  expectStatus(limited, 429);
  assert.equal(limited.headers.get('retry-after'), '600');
  now += 10 * 60 * 1000;
  expectStatus(await login(valid), 200);
});
