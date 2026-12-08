import { RequestError, sendJson } from './provisioning-http.mjs';

const modes = new Set(['SIMUL', 'REAL']);

export function requestMode(url) {
  const choices = new URL(url, 'http://localhost').searchParams.getAll('mode');
  if (choices.length > 1 || (choices.length === 1 && !modes.has(choices[0]))) {
    throw new RequestError(400, 'mode는 REAL 또는 SIMUL이어야 합니다.');
  }
  return choices[0] ?? 'SIMUL';
}

export function createModeRoutes({ simProxmox, realProxmox, hostReceiver }) {
  function handle(req, res, path, mode) {
    if (!path.startsWith('/api/')) return false;
    if (mode === 'REAL' && req.method !== 'GET') {
      req.resume();
      sendJson(res, 403, { mode, error: 'REAL에서는 연동된 관제 데이터를 조회할 수 있습니다.' });
      return true;
    }
    if (req.method === 'GET' && path === '/api/mode') {
      sendJson(res, 200, {
        mode, sources: mode === 'REAL'
          ? { proxmox: Boolean(realProxmox), linuxAgent: hostReceiver.status().configured }
          : { emulator: true },
      });
      return true;
    }
    if (req.method === 'GET' && path === '/api/virtualization') {
      const overview = mode === 'SIMUL' ? simProxmox.snapshot() : realProxmox?.snapshot();
      const expectedSource = mode === 'SIMUL' ? 'lab' : 'proxmox';
      sendJson(res, 200, overview?.source === expectedSource ? overview : {
        source: expectedSource, status: 'unconfigured', collectedAt: null, attemptedAt: null,
        stale: false, error: null, nodes: [], guests: [],
      });
      return true;
    }
    if (path.startsWith('/api/real/')) {
      if (mode === 'REAL' && req.method === 'GET' && path === '/api/real/hosts') {
        sendJson(res, 200, hostReceiver.status());
      } else {
        sendJson(res, 404, { mode, error: '이 모드에서 사용할 수 없는 경로입니다.' });
      }
      return true;
    }
    if (mode === 'REAL') {
      sendJson(res, 409, { mode, error: '이 화면에 연결된 실측 데이터가 없습니다.' });
      return true;
    }
    return false;
  }
  return { handle };
}
