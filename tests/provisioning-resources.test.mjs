import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { RequestError, sendJson } from '../provisioning-http.mjs';
import { createProvisioningResources } from '../provisioning-resources.mjs';

async function service(t) {
  const db = new DatabaseSync(':memory:');
  const resources = createProvisioningResources(db);
  const server = createServer(async (req, res) => {
    try {
      const handled = await resources.handle(req, res, req.url.split('?')[0]);
      if (!handled) sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      if (error instanceof RequestError) sendJson(res, error.status, { error: error.message });
      else {
        sendJson(res, 500, { error: error.message });
      }
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });

  async function call(path, { method = 'GET', input, code = 200 } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/provisioning' + path, {
      method,
      headers: input === undefined ? {} : { 'Content-Type': 'application/json' },
      body: input === undefined ? undefined : JSON.stringify(input),
      signal: AbortSignal.timeout(4000),
    });
    const body = response.headers.get('content-type')?.includes('text/csv') ? await response.text() : await response.json();
    assert.equal(response.status, code, path + ': ' + JSON.stringify(body));
    return body;
  }

  const post = (path, input, code = 201) => call(path, { method: 'POST', input, code });
  return { call, post, db };
}

test('provisioning resource pools validate ranges and reflect job reservations', async t => {
  const { call, post, db } = await service(t);
  const initial = await call('/resources');
  assert.equal(initial.assets.length, 22);
  assert.equal(initial.pools.find(pool => pool.kind === 'number').counts.free, 8);

  const number = {
    kind: 'number', label: '시험 번호 세트', start: 'LAB-MDN-0100', size: 5, site: 'LAB-B', dnn: 'lab.test',
  };
  const { pool: numberPool } = await post('/pools', number);
  assert.equal(numberPool.end, 'LAB-MDN-0104');
  await post('/pools', { ...number, start: 'LAB-MDN-0104' }, 409);
  await post('/pools', { ...number, start: 'LAB-MDN-9998' }, 400);
  await post('/pools', { ...number, start: '01012345678' }, 400);
  await post('/pools', { ...number, site: 'a-real-site' }, 400);

  const network = { kind: 'ip', label: '시험 데이터 대역', cidr: '192.0.2.16/28', start: '192.0.2.18', end: '192.0.2.22' };
  const { pool: ipPool } = await post('/pools', network);
  assert.equal(ipPool.size, 5);
  await post('/pools', { ...network, cidr: '192.0.2.16/30', start: undefined, end: undefined }, 409);
  await post('/pools', { ...network, cidr: '192.0.2.17/28' }, 400);
  await post('/pools', { ...network, cidr: '192.0.2.16/28/29' }, 400);
  await post('/pools', { ...network, start: '192.0.2.16' }, 400);
  await post('/pools', { ...network, end: '192.0.2.31' }, 400);
  await post('/pools', { ...network, cidr: '10.0.0.0/24', start: undefined, end: undefined }, 400);

  const { assets } = await call('/resources');
  const slots = assets.filter(asset => asset.poolId === numberPool.id);
  assert.equal(slots.length, 5);
  assert.ok(slots.every(asset => asset.site === 'LAB-B' && asset.dnn === 'lab.test'));
  db.exec('CREATE TABLE provisioning_reservations (asset_id TEXT PRIMARY KEY, subscription_id TEXT, job_id TEXT)');
  const reserve = db.prepare('INSERT INTO provisioning_reservations VALUES (?,?,?)');
  reserve.run(slots[0].id, null, 'LAB-JOB');
  reserve.run(slots[1].id, 'LAB-SUB', null);

  const updated = await call('/resources');
  assert.deepEqual(updated.pools.find(pool => pool.id === numberPool.id).counts, {
    free: 3, reserved: 1, allocated: 1, unavailable: 0,
  });
  assert.equal(updated.assets.find(asset => asset.id === slots[0].id).occupancy, 'reserved');
  assert.equal(updated.assets.find(asset => asset.id === slots[1].id).occupancy, 'allocated');
});

test('device and SIM registration separates validation, staging and review', async t => {
  const { post, call } = await service(t);
  const deviceModel = { kind: 'device', label: '시험 모뎀', vendor: 'LAB 제품', modelType: 'modem' };
  const { model } = await post('/models', deviceModel);
  assert.equal(model.kind, 'device');
  await post('/models', deviceModel, 409);
  const path = '/models/' + model.id;
  await call(path, { method: 'PUT', input: { label: '수정 모뎀' } });

  const sample = { kind: 'device', value: 'LAB-TERM-ALPHA', modelId: model.id, serial: 'LAB-SERIAL-ALPHA' };
  const { asset } = await post('/resources', sample);
  assert.equal(asset.status, 'pending');
  await post('/resources', sample, 409);
  await post('/resources', { ...sample, value: 'LAB-TERM-SECOND' }, 409);
  await post('/resources', { ...sample, value: '490154203237518' }, 400);
  await post('/resources', { ...sample, value: 'LAB-TERM-OTHER', serial: 0 }, 400);
  await post('/resources', { ...sample, value: 'LAB-TERM-OTHER', ki: 'test-forbidden-field' }, 400);

  const header = 'value,modelId,site,serial';
  const csv = header + '\r\nLAB-ICCID-BATCH-A,,LAB-A,\r\nLAB-ICCID-BATCH-B,,LAB-B,\r\n';
  const preview = await post('/resources/import', { kind: 'sim', csv, validateOnly: true }, 200);
  assert.equal(preview.count, 2);
  assert.ok(!(await call('/resources')).assets.some(row => row.value === 'LAB-ICCID-BATCH-A'));
  await post('/resources/import', {
    kind: 'sim', csv: header + '\nLAB-ICCID-BATCH-A,,,\nLAB-ICCID-BATCH-A,,,\n',
  }, 409);
  assert.ok(!(await call('/resources')).assets.some(row => row.value === 'LAB-ICCID-BATCH-A'));
  await post('/resources/import', {
    kind: 'sim', csv: header + '\n=EXAMPLE(),,,\n',
  }, 400);
  const imported = await post('/resources/import', { kind: 'sim', csv });
  assert.equal(imported.assets.length, 2);
  const [approve, reject] = imported.assets;
  await post('/resources/' + reject.id + '/review', { decision: 'reject', note: '시험 반려' }, 200);
  await post('/resources/review', { ids: [approve.id, reject.id], decision: 'approve' }, 409);
  assert.equal((await call('/resources')).assets.find(row => row.id === approve.id).status, 'pending');
  await post('/resources/review', { ids: [asset.id, approve.id], decision: 'approve' }, 200);
  assert.ok((await call('/resources')).assets.some(row => row.id === asset.id && row.occupancy === 'free'));
  const exported = await call('/resources/export?kind=sim');
  assert.match(exported, /LAB-ICCID-BATCH-B.*rejected/);
  assert.doesNotMatch(exported, /LAB-TERM-ALPHA/);
  assert.match(await call('/resources/template/device'), /^value,modelId,site,serial/);

  await call(path, { method: 'DELETE' });
  await post('/resources', { ...sample, value: 'LAB-TERM-OTHER', serial: 'LAB-SERIAL-OTHER' }, 400);
});

test('SIM demo manufacturing generates non-secret input and stages completed samples once', async t => {
  const { post, call } = await service(t);
  const { item: draft } = await post('/manufacturing', { modelId: 'LAB-MODEL-SIM', count: 2, site: 'LAB-B' });
  assert.equal(draft.status, 'draft');
  const path = '/manufacturing/' + draft.id;
  await call(path + '/input', { code: 409 });
  await post(path + '/transition', { action: 'complete' }, 409);
  const { item: submitted } = await post(path + '/transition', { action: 'submit' }, 200);
  assert.equal(submitted.status, 'submitted');
  const file = await call(path + '/input');
  assert.match(file, /^contract_version,dataset,manufacturing_id,model_id,site,lab_iccid/);
  assert.match(file, /LAB-ICCID-MFG-/);
  assert.doesNotMatch(file, /opc|authkey/i);
  const { item: completed } = await post(path + '/transition', { action: 'complete' }, 200);
  assert.equal(completed.status, 'completed');
  await post(path + '/transition', { action: 'complete' }, 409);
  const generated = (await call('/resources')).assets.filter(row => row.kind === 'sim' && row.site === 'LAB-B');
  assert.equal(generated.length, 2);
  assert.ok(generated.every(asset => asset.status === 'pending' && file.includes(asset.value)));
  const { item: cancel } = await post('/manufacturing', { count: 1 });
  const { item: cancelled } = await post('/manufacturing/' + cancel.id + '/transition', { action: 'cancel' }, 200);
  assert.equal(cancelled.status, 'cancelled');
});
