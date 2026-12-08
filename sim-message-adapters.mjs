import { createHash, createHmac, generateKeyPairSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { connect as connectTls, createServer as createTlsServer } from 'node:tls';
import ssh2 from 'ssh2';
import { getLabTls } from './lab-tls.mjs';
import { labError } from './lab-collection.mjs';

const host = '127.0.0.1';
const endpointHosts = new Set([host, 'localhost']);
const assetIdPattern = /^SRV-\d{2,6}$/;
const facility = 16 * 8;
const stateSeverity = { critical: 2, warning: 4, unknown: 5, normal: 6 };
const sftpFile = '/telemetry/snapshot.json';
const maxFrame = 512;
const maxFile = 16384;
const maxServers = 48;
const { OPEN_MODE, STATUS_CODE } = ssh2.utils.sftp;

function sameSecret(actual, expected) {
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function trackConnection(collection, connection) {
  collection.add(connection);
  connection.once('close', () => collection.delete(connection));
}

async function listen(listener, port) {
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(port, host, () => {
      listener.off('error', reject);
      resolve(listener.address().port);
    });
  });
}

function closeListener(listener, connections) {
  return new Promise((resolve, reject) => {
    listener.close(error => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
      else resolve();
    });
    for (const connection of connections) {
      if (typeof connection.destroy === 'function') connection.destroy();
      else connection.end();
    }
  });
}

function checkProfile(profile, serverId, protocol, binding, signal) {
  if (profile.protocol !== protocol || !endpointHosts.has(profile.host) || profile.port !== binding.port ||
      profile.path !== binding.path || typeof serverId !== 'string' || !assetIdPattern.test(serverId)) {
    throw labError('profile-endpoint');
  }
  if (profile.credentialRef !== binding.credentialRef) throw labError('auth-reference');
  if (!Number.isInteger(profile.timeoutMs) || profile.timeoutMs < 100 || profile.timeoutMs > 60000) {
    throw labError('invalid-timeout');
  }
  const deadline = AbortSignal.timeout(profile.timeoutMs);
  const requestSignal = signal ? AbortSignal.any([deadline, signal]) : deadline;
  if (requestSignal.aborted) throw labError('timeout');
  return requestSignal;
}

function stateOf(asset) {
  if (!asset || !Object.hasOwn(stateSeverity, asset.state)) throw labError('invalid-sample');
  return asset.state;
}

function syslogEnvelope(item, trace, key) {
  const plain = [item.timestamp, item.serverId, item.state, trace].join(' ');
  const signature = createHmac('sha256', key).update(plain).digest('hex');
  const pri = facility + stateSeverity[item.state];
  // RFC 5424 with private, documentation-only enterprise SD-ID. RFC 5425 uses octet counts.
  const event = `<${pri}>1 ${item.timestamp} ${item.serverId} in-netdeck - INV-STATE [inventory@32473 request="${trace}" state="${item.state}" digest="${signature}"]`;
  return Buffer.from(String(Buffer.byteLength(event, 'utf8')) + ' ' + event, 'utf8');
}

function parseSyslog(frame, key) {
  const separator = frame.indexOf(32);
  if (separator < 1 || separator > 3) return null;
  const length = frame.subarray(0, separator).toString('ascii');
  const body = frame.subarray(separator + 1);
  if (!/^[1-9]\d*$/.test(length) || Number(length) !== body.length || body.length > maxFrame) return null;
  const match = /^<(\d{3})>1 (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (SRV-\d{2,6}) in-netdeck - INV-STATE \[inventory@32473 request="([a-f0-9]{32})" state="(critical|warning|unknown|normal)" digest="([a-f0-9]{64})"\]$/
    .exec(body.toString('utf8'));
  if (!match) return null;
  const [, priority, timestamp, serverId, trace, state, digest] = match;
  if (Number(priority) !== facility + stateSeverity[state] || !Number.isFinite(Date.parse(timestamp))) return null;
  const expected = createHmac('sha256', key).update([timestamp, serverId, state, trace].join(' ')).digest();
  if (!sameSecret(Buffer.from(digest, 'hex'), expected)) return null;
  return { serverId, trace, state, collectedAt: timestamp };
}

async function startSyslog(getAssets, port) {
  const { key, cert, ca } = await getLabTls('simul-syslog');
  const signingKey = randomBytes(32);
  const sockets = new Set();
  const awaiting = new Map();
  const server = createTlsServer({ key, cert, minVersion: 'TLSv1.2', handshakeTimeout: 3500 }, socket => {
    const chunks = [];
    let size = 0;
    socket.setTimeout(3500, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', chunk => {
      size += chunk.length;
      if (size > maxFrame + 4) socket.destroy();
      else chunks.push(chunk);
    });
    socket.on('end', () => {
      const event = parseSyslog(Buffer.concat(chunks), signingKey);
      if (!event) return;
      const waiter = awaiting.get(event.trace);
      if (waiter?.serverId === event.serverId) waiter.accept(event);
    });
  });
  server.on('connection', socket => trackConnection(sockets, socket));
  const binding = Object.freeze({ port: await listen(server, port), path: '', credentialRef: 'simul/syslog-tls' });
  return {
    binding,
    async collect(profile, serverId, signal) {
      const deadline = checkProfile(profile, serverId, 'syslog-tls', binding, signal);
      const asset = getAssets().find(asset => asset.id === serverId);
      if (!asset) throw labError('unknown-server');
      const trace = randomBytes(16).toString('hex');
      const frame = syslogEnvelope({ serverId, state: stateOf(asset), timestamp: new Date().toISOString() }, trace, signingKey);
      let socket;
      try {
        return await new Promise((resolve, reject) => {
          awaiting.set(trace, { serverId, accept: ({ state, collectedAt }) => resolve({ state, collectedAt }) });
          socket = connectTls({
            host, port: binding.port, ca, minVersion: 'TLSv1.2', rejectUnauthorized: true, signal: deadline,
          }, () => socket.end(frame));
          socket.on('error', error => {
            const certificateError = typeof error.code === 'string' && (
              /CERT|TLS|SSL/.test(error.code) || error.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
            );
            reject(labError(deadline.aborted ? 'timeout' : certificateError ? 'tls-error' : 'transport-error'));
          });
          socket.once('close', () => reject(labError(deadline.aborted ? 'timeout' : 'invalid-response')));
        });
      } finally {
        awaiting.delete(trace);
        socket?.destroy();
      }
    },
    close: () => closeListener(server, sockets),
  };
}

function osSample(asset) {
  const metrics = ['cpu', 'memory', 'disk', 'rxMbps', 'txMbps'].map((name, index) => [
    name, Number.isFinite(asset[name]) && asset[name] >= 0 && (index >= 3 || asset[name] <= 100) ? asset[name] : null,
  ]);
  return { state: stateOf(asset), ...Object.fromEntries(metrics) };
}

function buildFile(getAssets) {
  const assets = getAssets().filter(asset => assetIdPattern.test(asset.id));
  if (assets.length > maxServers || new Set(assets.map(asset => asset.id)).size !== assets.length) {
    throw labError('invalid-sample');
  }
  return Buffer.from(JSON.stringify({
    schemaVersion: 1,
    source: 'simul',
    observedAt: new Date().toISOString(),
    servers: assets.map(asset => ({ serverId: asset.id, ...osSample(asset) })),
  }));
}

function readOnlySftp(stream, getAssets) {
  const handles = new Map();
  stream.on('OPEN', (id, path, flags) => {
    if (path !== sftpFile) return stream.status(id, STATUS_CODE.NO_SUCH_FILE);
    if (flags !== OPEN_MODE.READ) return stream.status(id, STATUS_CODE.PERMISSION_DENIED);
    if (handles.size >= 8) return stream.status(id, STATUS_CODE.FAILURE);
    try {
      const data = buildFile(getAssets);
      if (data.length > maxFile) return stream.status(id, STATUS_CODE.FAILURE);
      const handle = randomBytes(12);
      handles.set(handle.toString('hex'), data);
      stream.handle(id, handle);
    } catch {
      stream.status(id, STATUS_CODE.FAILURE);
    }
  });
  stream.on('FSTAT', (id, handle) => {
    const data = handles.get(handle.toString('hex'));
    if (data) stream.attrs(id, { size: data.length, mode: 0o100400 });
    else stream.status(id, STATUS_CODE.FAILURE);
  });
  stream.on('READ', (id, handle, offset, length) => {
    const data = handles.get(handle.toString('hex'));
    if (!data || !Number.isSafeInteger(offset) || offset < 0 || length < 1) return stream.status(id, STATUS_CODE.FAILURE);
    if (offset >= data.length) return stream.status(id, STATUS_CODE.EOF);
    return stream.data(id, data.subarray(offset, offset + Math.min(length, maxFile)));
  });
  stream.on('CLOSE', (id, handle) => {
    const removed = handles.delete(handle.toString('hex'));
    stream.status(id, removed ? STATUS_CODE.OK : STATUS_CODE.FAILURE);
  });
  for (const operation of ['WRITE', 'REMOVE', 'RENAME', 'MKDIR', 'RMDIR', 'SETSTAT', 'FSETSTAT', 'SYMLINK']) {
    stream.on(operation, id => stream.status(id, STATUS_CODE.PERMISSION_DENIED));
  }
}

function decodeFile(buffer, serverId) {
  let data;
  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw labError('invalid-response');
  }
  if (data?.schemaVersion !== 1 || data.source !== 'simul' ||
      typeof data.observedAt !== 'string' || !Number.isFinite(Date.parse(data.observedAt)) ||
      !Array.isArray(data.servers) || data.servers.length > maxServers) {
    throw labError('invalid-response');
  }
  const matches = data.servers.filter(sample => sample?.serverId === serverId);
  if (!matches.length) throw labError('unknown-server');
  if (matches.length !== 1) throw labError('invalid-response');
  return { ...osSample(matches[0]), collectedAt: data.observedAt };
}

async function startSftp(getAssets, port) {
  const credentials = { username: 'simul-reader', password: randomBytes(32).toString('base64url') };
  const secret = Buffer.from(credentials.password);
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = privateKey.export({ type: 'sec1', format: 'pem' });
  const fingerprint = Buffer.from(createHash('sha256').update(ssh2.utils.parseKey(key).getPublicSSH()).digest('hex'), 'ascii');
  const connections = new Set();
  const server = new ssh2.Server({ hostKeys: [key] }, connection => {
    trackConnection(connections, connection);
    connection.on('error', () => {});
    connection.on('authentication', context => {
      if (context.method === 'password' && context.username === credentials.username &&
          sameSecret(Buffer.from(context.password), secret)) {
        context.accept();
      } else {
        context.reject(['password']);
      }
    });
    connection.on('ready', () => {
      let opened = false;
      connection.on('session', (accept, reject) => {
        if (opened) return reject();
        opened = true;
        const session = accept();
        session.once('sftp', acceptSftp => readOnlySftp(acceptSftp(), getAssets));
      });
    });
  });
  const binding = Object.freeze({ port: await listen(server, port), path: sftpFile, credentialRef: 'simul/sftp' });
  return {
    binding,
    async collect(profile, serverId, signal) {
      const deadline = checkProfile(profile, serverId, 'sftp', binding, signal);
      const client = new ssh2.Client();
      let onAbort;
      let keyMismatch = false;
      try {
        const data = await new Promise((resolve, reject) => {
          onAbort = () => reject(labError('timeout'));
          deadline.addEventListener('abort', onAbort, { once: true });
          client.on('error', error => reject(labError(
            deadline.aborted || error.level === 'client-timeout' ? 'timeout'
              : keyMismatch ? 'host-key-error' : 'transport-error'
          )));
          client.once('close', () => reject(labError(deadline.aborted ? 'timeout' : 'transport-error')));
          client.once('ready', () => {
            client.sftp((error, stream) => {
              if (error) return reject(labError('transport-error'));
              const input = stream.createReadStream(binding.path, { start: 0, end: maxFile });
              const chunks = [];
              let size = 0;
              input.on('data', chunk => {
                size += chunk.length;
                if (size > maxFile) {
                  input.destroy();
                  reject(labError('invalid-response'));
                } else {
                  chunks.push(chunk);
                }
              });
              input.once('error', () => reject(labError('invalid-response')));
              input.once('end', () => resolve(Buffer.concat(chunks)));
            });
          });
          client.connect({
            host, port: binding.port, ...credentials, readyTimeout: profile.timeoutMs, hostHash: 'sha256',
            hostVerifier: digest => {
              keyMismatch = !sameSecret(Buffer.from(digest, 'ascii'), fingerprint);
              return !keyMismatch;
            },
          });
        });
        return decodeFile(data, serverId);
      } finally {
        deadline.removeEventListener('abort', onAbort);
        client.destroy();
      }
    },
    close: () => closeListener(server, connections),
  };
}

export async function startSimMessageAdapters({ getAssets, syslogPort = 3461, sftpPort = 3462 }) {
  if (typeof getAssets !== 'function') throw new Error('A SIMUL asset source is required');
  const syslog = await startSyslog(getAssets, syslogPort);
  try {
    const sftp = await startSftp(getAssets, sftpPort);
    return {
      bindings: { 'syslog-tls': syslog.binding, sftp: sftp.binding },
      adapters: { 'syslog-tls': syslog, sftp },
      close: () => Promise.all([syslog.close(), sftp.close()]),
    };
  } catch (error) {
    await syslog.close();
    throw error;
  }
}
