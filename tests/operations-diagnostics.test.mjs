import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOperationsDiagnosis, createDiagnosticExport } from '../public/operations.js';

const now = new Date('2026-12-08T06:40:00.000Z');
const lastSuccess = '2026-12-08T06:32:00.000Z';
const lastAttempt = '2026-12-08T06:38:10.500Z';

test('operations triage prioritizes incidents and reconciliation over stale data', () => {
  const diagnosis = buildOperationsDiagnosis({
    collector: { status: 'stale', lastSnapshotAt: lastSuccess, profiles: [
      { serverId: 'SRV-01', protocol: 'redfish', status: 'error', code: 'auth-reference', checkedAt: lastAttempt, lastSuccessAt: lastSuccess },
      { serverId: 'SRV-02', protocol: 'snmp-v3', status: 'stale', code: 'ok', checkedAt: lastSuccess },
    ] },
    storage: { ready: true },
    provisioning: { stats: { UNKNOWN: 2, FAILED: 1, SUCCEEDED: 3 } },
    incidents: { critical: 1, warning: 2 },
  }, {
    source: 'lab', status: 'error', stale: true, collectedAt: lastSuccess, attemptedAt: lastAttempt, error: { code: 'tls' },
  }, { now });

  assert.deepEqual(diagnosis.priorities.map(item => item.code), [
    'provisioning-unknown', 'active-incidents', 'snapshot-collector', 'server-profiles', 'provisioning-failed', 'virtualization',
  ]);
  assert.deepEqual(diagnosis.priorities.map(item => item.level), [1, 1, 2, 2, 2, 2]);
  assert.equal(diagnosis.virtualization.status, 'error');
  assert.notEqual(diagnosis.virtualization.checkedAt, diagnosis.virtualization.lastSuccessAt);
  assert.equal(diagnosis.profiles[0].lastSuccessAt, lastSuccess);
  assert.equal(diagnosis.profiles[1].lastSuccessAt, null, 'stale timestamp may be a failed attempt');
  assert.match(diagnosis.priorities[0].steps.join(' '), /재전송을 보류/);
  assert.match(diagnosis.priorities.at(-1).steps[0], /CA/);
});

test('diagnostic export omits identifiers, endpoints, credentials and unrecognized payload values', () => {
  const token = 'live-observer@realm!system-secret';
  const managementAddress = 'https://10.13.9.17:8006/';
  const diagnosis = buildOperationsDiagnosis({
    storage: { ready: true, path: '/private/db' },
    collector: { status: 'success', lastSnapshotAt: lastSuccess, profiles: [
      { serverId: 'SRV-99', protocol: 'redfish', status: 'success', code: 'ok', checkedAt: lastAttempt, host: managementAddress, credentialRef: token },
      { serverId: managementAddress, protocol: token, status: token, code: token, checkedAt: token },
    ] },
    incidents: { critical: 0, warning: 1, addresses: [managementAddress] },
    provisioning: { stats: { UNKNOWN: 0, SUCCEEDED: 5 }, jobs: [{ subject: 'sensitive user', token }] },
  }, {
    source: 'proxmox', status: 'error', error: { code: 'auth', message: managementAddress + token },
    nodes: [{ id: token, name: managementAddress }], guests: [{ name: 'real host name' }],
  }, { now });
  const exported = createDiagnosticExport(diagnosis);
  const output = JSON.stringify(exported);

  assert.equal(exported.schemaVersion, 1);
  for (const forbidden of [token, managementAddress, 'SRV-99', '/private/db', 'sensitive user', 'real host name', 'credentialRef']) {
    assert.ok(!output.includes(forbidden), 'diagnostic export contains excluded source data');
  }
  assert.deepEqual(exported.collector.profiles[0], {
    protocol: 'redfish', status: 'success', code: 'ok', checkedAt: lastAttempt, lastSuccessAt: lastAttempt,
  });
  assert.deepEqual(exported.collector.profiles[1], {
    protocol: null, status: 'unknown', code: null, checkedAt: null, lastSuccessAt: null,
  });
  assert.deepEqual(exported.incidents, { critical: 0, warning: 1 });
});

test('operations distinguish an unavailable endpoint from a valid failed check', () => {
  const diagnosis = buildOperationsDiagnosis({
    storage: { ready: true },
    collector: { status: 'success', lastSnapshotAt: lastSuccess },
    provisioning: { stats: { UNKNOWN: 1 } },
  }, {
    status: 'ok', collectedAt: lastSuccess, attemptedAt: lastAttempt,
  }, { now, operationsReachable: false, virtualizationReachable: false });

  assert.equal(diagnosis.collector.status, 'unavailable');
  assert.equal(diagnosis.collector.lastSuccessAt, lastSuccess);
  assert.equal(diagnosis.virtualization.status, 'unavailable');
  assert.equal(diagnosis.jobs.stats.UNKNOWN, 1, 'last observed count is retained');
  assert.equal(diagnosis.jobs.stats.FAILED, null, 'missing counts are not treated as zero');
  assert.deepEqual(diagnosis.priorities.map(item => item.code), ['operations-unavailable', 'virtualization']);
});
