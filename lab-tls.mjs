import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function issueLoopbackCertificate(service) {
  const directory = await mkdtemp(join(tmpdir(), 'smartship-tls-'));
  const openssl = args => run('openssl', args, { cwd: directory, timeout: 10000 });
  const curve = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc'];
  try {
    await writeFile(join(directory, 'loopback.cnf'), [
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
      'authorityKeyIdentifier=keyid,issuer',
      '',
    ].join('\n'), { mode: 0o600 });
    await openssl([
      'req', '-x509', ...curve, '-days', '30', '-sha256', '-subj', '/CN=Smartship Lab ' + service + ' CA',
      '-keyout', 'ca.key', '-out', 'ca.pem',
      '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    ]);
    await openssl([
      'req', '-new', ...curve, '-subj', '/CN=localhost', '-keyout', 'server.key', '-out', 'server.csr',
    ]);
    await openssl([
      'x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
      '-days', '30', '-sha256', '-extfile', 'loopback.cnf', '-out', 'server.pem',
    ]);
    const [key, cert, ca] = await Promise.all(
      ['server.key', 'server.pem', 'ca.pem'].map(file => readFile(join(directory, file)))
    );
    return { key, cert, ca };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function getLabTls(service = 'smartship') {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(service)) throw new Error('Invalid lab TLS service name');
  return issueLoopbackCertificate(service);
}
