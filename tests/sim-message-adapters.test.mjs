import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createServer as createTcpServer } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import test from 'node:test';
import ssh2 from 'ssh2';
import { getLabTls } from '../lab-tls.mjs';
import { startSimMessageAdapters } from '../sim-message-adapters.mjs';

const host = '127.0.0.1';
const first = { id: 'SRV-01', state: 'warning', cpu: 43, memory: 71, disk: 25, rxMbps: 106.4, txMbps: 78.9 };
const second = { id: 'SRV-02', state: 'normal', cpu: null, memory: 0, disk: 104, rxMbps: -1, txMbps: 1 };
const profilesAt = (bindings, protocol) => ({ ...bindings[protocol], protocol, host, timeoutMs: 3000 });

async function replaceListener(t, listener, port, disconnect) {
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(port, host, resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    listener.close(error => error ? reject(error) : resolve());
    disconnect?.();
  }));
}

test('SIMUL Syslog/TLS uses correlated messages and verifies the configured TLS identity', { timeout: 10000 }, async t => {
  let assets = [first, second];
  const lab = await startSimMessageAdapters({ getAssets: () => assets, syslogPort: 0, sftpPort: 0 });
  t.after(() => lab.close());
  const profile = profilesAt(lab.bindings, 'syslog-tls');
  const adapter = lab.adapters['syslog-tls'];
  assert.equal(profile.path, '');
  const values = await Promise.all([
    adapter.collect(profile, first.id),
    adapter.collect({ ...profile, host: 'localhost' }, second.id),
    adapter.collect(profile, first.id),
  ]);
  assert.deepEqual(values.map(sample => sample.state), ['warning', 'normal', 'warning']);
  for (const packet of values) {
    assert.deepEqual(Object.keys(packet).sort(), ['collectedAt', 'state']);
    assert.ok(Number.isFinite(Date.parse(packet.collectedAt)));
  }
  assets = [{ ...first, state: 'unknown' }];
  assert.equal((await adapter.collect(profile, first.id)).state, 'unknown');
  await assert.rejects(adapter.collect(profile, second.id), { code: 'unknown-server' });
  await assert.rejects(adapter.collect({ ...profile, credentialRef: 'missing' }, first.id), { code: 'auth-reference' });
  await assert.rejects(adapter.collect({ ...profile, host: '192.0.2.4' }, first.id), { code: 'profile-endpoint' });
  await assert.rejects(adapter.collect({ ...profile, path: '/messages' }, first.id), { code: 'profile-endpoint' });
  await assert.rejects(adapter.collect(profile, first.id, AbortSignal.abort()), { code: 'timeout' });

  await lab.close();
  const { cert, key } = await getLabTls('untrusted-syslog-test');
  let received = 0;
  const replacement = createTlsServer({ cert, key }, socket => socket.on('data', chunk => { received += chunk.length; }));
  await replaceListener(t, replacement, profile.port);
  await assert.rejects(adapter.collect(profile, first.id), { code: 'tls-error' });
  assert.equal(received, 0, 'untrusted peer never received an event');
});

test('SIMUL SFTP reads versioned telemetry over pinned SSH and denies invalid profiles', { timeout: 10000 }, async t => {
  const lab = await startSimMessageAdapters({ getAssets: () => [first, second], syslogPort: 0, sftpPort: 0 });
  t.after(() => lab.close());
  const profile = profilesAt(lab.bindings, 'sftp');
  const adapter = lab.adapters.sftp;
  assert.equal(profile.path, '/telemetry/snapshot.json');
  const [sample, empty] = await Promise.all([adapter.collect(profile, first.id), adapter.collect(profile, second.id)]);
  assert.deepEqual(
    [sample.state, sample.cpu, sample.memory, sample.disk, sample.rxMbps, sample.txMbps],
    ['warning', 43, 71, 25, 106.4, 78.9],
  );
  assert.deepEqual(
    [empty.state, empty.cpu, empty.memory, empty.disk, empty.rxMbps, empty.txMbps],
    ['normal', null, 0, null, null, 1],
  );
  assert.ok(Number.isFinite(Date.parse(sample.collectedAt)));
  await assert.rejects(adapter.collect(profile, 'SRV-29'), { code: 'unknown-server' });
  await assert.rejects(adapter.collect({ ...profile, credentialRef: 'wrong' }, first.id), { code: 'auth-reference' });
  await assert.rejects(adapter.collect({ ...profile, path: '/telemetry/../../private' }, first.id), { code: 'profile-endpoint' });
  await assert.rejects(adapter.collect({ ...profile, port: 22 }, first.id), { code: 'profile-endpoint' });
  await assert.rejects(adapter.collect({ ...profile, timeoutMs: 99 }, first.id), { code: 'invalid-timeout' });

  const anonymous = new ssh2.Client();
  try {
    await assert.rejects(new Promise((resolve, reject) => {
      anonymous.once('ready', resolve).once('error', reject);
      anonymous.connect({ host, port: profile.port, username: 'simul-reader', password: 'different-test-credential', readyTimeout: 2000 });
    }), /All configured authentication methods failed/);
  } finally {
    anonymous.destroy();
  }

  await lab.close();
  let authenticationAttempts = 0;
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const replacement = new ssh2.Server({ hostKeys: [privateKey.export({ format: 'pem', type: 'sec1' })] }, connection => {
    connection.on('error', () => {});
    connection.on('authentication', context => {
      authenticationAttempts++;
      context.reject();
    });
  });
  await replaceListener(t, replacement, profile.port);
  await assert.rejects(adapter.collect(profile, first.id), { code: 'host-key-error' });
  assert.equal(authenticationAttempts, 0, 'wrong host key rejected before authentication');
});

test('SIMUL transport deadline releases an incomplete SFTP connection', { timeout: 5000 }, async t => {
  const lab = await startSimMessageAdapters({ getAssets: () => [first], syslogPort: 0, sftpPort: 0 });
  const profile = profilesAt(lab.bindings, 'sftp');
  await lab.close();
  const sockets = new Set();
  const replacement = createTcpServer(socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await replaceListener(t, replacement, profile.port, () => {
    for (const socket of sockets) socket.destroy();
  });
  await assert.rejects(lab.adapters.sftp.collect({ ...profile, timeoutMs: 150 }, first.id), { code: 'timeout' });
});
