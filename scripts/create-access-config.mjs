import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { createPasswordHash } from '../access-control.mjs';

const usage = '사용법: node scripts/create-access-config.mjs <저장 경로> [--loopback-http]';
const usernameFormat = /^[a-z0-9][a-z0-9._-]{0,63}$/;

async function main() {
  const [path, ...options] = process.argv.slice(2);
  if (path === '--help' && !options.length) {
    console.log(usage);
    return;
  }
  if (!path || path.startsWith('--') || options.length > 1 || (options.length && options[0] !== '--loopback-http')) {
    throw new Error(usage);
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('비밀번호를 안전하게 입력할 수 있는 대화형 터미널에서 실행하세요.');
  }
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) process.stdout.write(chunk);
      callback();
    },
  });
  const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const signal = new AbortController();
  input.once('SIGINT', () => signal.abort());
  const question = prompt => input.question(prompt, { signal: signal.signal });
  async function secret(prompt) {
    process.stdout.write(prompt);
    hidden = true;
    try {
      return await question('');
    } finally {
      hidden = false;
      process.stdout.write('\n');
    }
  }
  const users = [];
  try {
    for (let i = 0; i < 32; i++) {
      const username = (await question('계정 이름: ')).trim().toLowerCase();
      if (!usernameFormat.test(username) || users.some(user => user.username === username)) {
        throw new Error('계정 이름은 영문·숫자로 시작하며 영문·숫자·._- 총 64자까지 사용할 수 있습니다. 중복은 허용하지 않습니다.');
      }
      const role = (await question('역할 (operator 또는 viewer): ')).trim();
      if (role !== 'operator' && role !== 'viewer') throw new Error('역할은 operator 또는 viewer를 입력하세요.');
      const password = await secret('비밀번호 (12자 이상): ');
      if (password !== await secret('비밀번호 확인: ')) throw new Error('비밀번호 확인 값이 일치하지 않습니다.');
      users.push({ username, role, passwordHash: await createPasswordHash(password) });
      if (i === 31 || !/^y(?:es)?$/i.test((await question('계정 추가? [y/N] ')).trim())) break;
    }
    const config = { version: 1, secureCookies: !options.length, sessionMinutes: 480, users };
    await writeFile(path, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log('접근 설정을 저장했습니다. NMS_ACCESS_CONFIG에 이 파일 경로를 설정하세요.');
  } finally {
    input.close();
  }
}

try {
  await main();
} catch (error) {
  if (error.name === 'AbortError') process.exitCode = 130;
  else {
    console.error(error.code === 'EEXIST' ? '이미 같은 경로에 파일이 있습니다. 다른 저장 경로를 지정하세요.' : error.message);
    process.exitCode = 1;
  }
}
