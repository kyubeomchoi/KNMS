const roleLabels = { operator: '운영자', viewer: '조회 전용' };

async function sessionRequest(path, data) {
  const options = { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) };
  if (data !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const error = new Error(body?.error || '세션 서비스에 연결하지 못했습니다.');
    error.status = response.status;
    throw error;
  }
  return body;
}

function nextPage() {
  const requestedPage = new URL(location.href).searchParams.get('next') ?? '/' + location.hash;
  try {
    const target = new URL(requestedPage, location.origin);
    if (target.origin === location.origin && target.pathname === '/') return target.pathname + target.search + target.hash;
  } catch {
    // An invalid return URL leads to the overview.
  }
  return '/';
}

export function redirectToLogin() {
  if (location.pathname === '/login') return;
  const page = location.pathname === '/' ? '/' + location.search + location.hash : '/';
  location.replace('/login?next=' + encodeURIComponent(page));
}

function displayFeedback(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle('error', error);
}

function mountLogin(form) {
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('.access-feedback');
  async function checkExistingSession() {
    try {
      const session = await sessionRequest('/api/session');
      if (!session.enabled || session.authenticated) location.replace(nextPage());
    } catch {
      // The form remains available for retrying a temporarily unavailable service.
    }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const username = form.elements.username.value.trim();
    if (!username) {
      displayFeedback(status, '아이디를 입력하세요.', true);
      form.elements.username.focus();
      return;
    }
    button.disabled = true;
    displayFeedback(status, '로그인하는 중입니다.');
    try {
      const session = await sessionRequest('/api/login', { username, password: form.elements.password.value });
      if (session.enabled && !session.authenticated) throw new Error('로그인 상태를 확인하지 못했습니다.');
      form.elements.password.value = '';
      location.replace(nextPage());
    } catch (error) {
      if (error.status === 401) {
        form.elements.password.value = '';
        form.elements.password.focus();
      }
      displayFeedback(status, error.name === 'TimeoutError' ? '로그인 응답이 지연되고 있습니다. 다시 시도하세요.' : error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  checkExistingSession();
}

function makeToolbar(session) {
  const element = document.createElement('span');
  element.className = 'access-toolbar';
  const role = document.createElement('strong');
  role.className = 'access-role';
  role.textContent = roleLabels[session.user.role] ?? roleLabels.viewer;
  const name = document.createElement('span');
  name.className = 'access-name';
  name.textContent = session.user.username;
  name.title = session.user.username;
  const logout = document.createElement('button');
  logout.type = 'button';
  logout.className = 'access-logout';
  logout.textContent = '로그아웃';
  const status = document.createElement('span');
  status.className = 'access-toolbar-feedback';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    displayFeedback(status, '');
    try {
      await sessionRequest('/api/logout', {});
      redirectToLogin();
    } catch (error) {
      if (error.status === 401) {
        redirectToLogin();
        return;
      }
      displayFeedback(status, error.name === 'TimeoutError' ? '로그아웃 응답이 지연되고 있습니다.' : error.message, true);
      logout.disabled = false;
    }
  });
  element.append(role, name, logout, status);
  return element;
}

export async function attachAccess(toolbar = document.querySelector('.connection')) {
  toolbar?.querySelector('.access-toolbar')?.remove();
  try {
    const session = await sessionRequest('/api/session');
    if (session.enabled === false) {
      document.body.dataset.accessRole = 'lab';
      return { ...session, readOnly: false };
    }
    if (!session.authenticated || !session.user) {
      document.body.dataset.accessRole = 'viewer';
      redirectToLogin();
      return { ...session, readOnly: true };
    }
    const readOnly = session.user.role !== 'operator';
    document.body.dataset.accessRole = readOnly ? 'viewer' : 'operator';
    toolbar?.append(makeToolbar(session));
    return { ...session, readOnly };
  } catch (error) {
    document.body.dataset.accessRole = 'viewer';
    if (error.status === 401) redirectToLogin();
    else if (toolbar) {
      const notice = document.createElement('span');
      notice.className = 'access-toolbar access-unavailable';
      notice.setAttribute('role', 'status');
      notice.textContent = '세션 확인 실패';
      toolbar.append(notice);
    }
    return { enabled: true, authenticated: false, user: null, readOnly: true };
  }
}

const loginForm = document.querySelector('[data-login-form]');
if (loginForm) mountLogin(loginForm);
