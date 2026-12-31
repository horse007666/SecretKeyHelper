// 界面自动化测试：启动真实 Electron 窗口，通过 Chrome DevTools Protocol 驱动界面完成全流程检查
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.SKH_SHOTS || path.join(os.tmpdir(), 'skh-shots');
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-ui-test-'));
const userDataReal = fs.realpathSync(userDataDir);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const port = await getFreePort();
const child = spawn(
  electronPath,
  [projectRoot, `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`],
  { stdio: 'ignore' }
);

const results = [];
function check(name, cond, detail = '') {
  results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
  if (!cond) process.exitCode = 1;
}

let ws;
try {
  fs.mkdirSync(SHOTS, { recursive: true });

  // 等待窗口就绪并连接调试端口
  let page = null;
  for (let i = 0; i < 80 && !page; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = targets.find((t) => t.type === 'page');
    } catch {
      // 窗口尚未启动完成，继续等待
    }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error('等待 Electron 窗口超时');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push('CONSOLE: ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  };

  function send(method, params = {}) {
    const id = ++nextId;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error('eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result.value;
  }

  async function shot(name) {
    const res = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(res.data, 'base64'));
  }

  await send('Runtime.enable');
  await send('Page.enable');
  await sleep(500);

  await evaluate(`
window.__t = {
  set(sel, value) { const el = document.querySelector(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); },
  change(sel, value) { const el = document.querySelector(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); },
  click(sel) { document.querySelector(sel).click(); },
  text(sel) { const el = document.querySelector(sel); return el ? el.textContent : null; },
  visible(sel) { const el = document.querySelector(sel); return !!el && !el.classList.contains('hidden'); },
  count(sel) { return document.querySelectorAll(sel).length; }
};
true;
`);

  // 1. 首次启动：创建主密码界面
  const info = await evaluate(`window.api.appInfo()`);
  const vaultFile = info.data.vaultPath;
  check('首次启动显示创建主密码', (await evaluate(`__t.text('#gate-title')`)) === '创建主密码');
  check('测试使用隔离的数据目录', vaultFile.startsWith(userDataReal), vaultFile);
  await shot('01-setup');

  // 2. 校验：密码过短
  await evaluate(`__t.set('#gate-password', '123')`);
  await evaluate(`__t.set('#gate-confirm', '123')`);
  await evaluate(`__t.click('#gate-submit')`);
  await sleep(200);
  check('短密码校验', (await evaluate(`__t.text('#gate-error')`)) === '主密码至少需要 8 位', await evaluate(`__t.text('#gate-error')`));

  // 3. 校验：两次不一致
  await evaluate(`__t.set('#gate-password', 'Master#2026')`);
  await evaluate(`__t.set('#gate-confirm', 'Master#2027')`);
  await evaluate(`__t.click('#gate-submit')`);
  await sleep(200);
  check('两次输入不一致校验', (await evaluate(`__t.text('#gate-error')`)) === '两次输入的主密码不一致');

  // 4. 创建成功
  await evaluate(`__t.set('#gate-confirm', 'Master#2026')`);
  await evaluate(`__t.click('#gate-submit')`);
  await sleep(900);
  check('创建后进入主界面', (await evaluate(`__t.visible('#app')`)) && !(await evaluate(`__t.visible('#gate')`)));
  check('欢迎页显示', (await evaluate(`__t.count('.welcome')`)) === 1);
  await shot('02-welcome');

  // 5. 新建条目
  await evaluate(`__t.click('#btn-new-entry')`);
  await sleep(200);
  await evaluate(`__t.set('#f-title', 'GitHub')`);
  await evaluate(`__t.set('.entry-editor input[placeholder^="用户名"]', 'mashenggege')`);
  await evaluate(`__t.set('.entry-editor input.mono-input', 'P@ssw0rd!2026')`);
  await evaluate(`__t.set('.entry-editor input[placeholder^="https"]', 'https://github.com')`);
  await evaluate(`__t.set('.entry-editor textarea', '个人主账号，已开启两步验证')`);
  await sleep(700);
  check('自动保存完成', (await evaluate(`__t.text('#save-state-text')`)) === '已保存', await evaluate(`__t.text('#save-state-text')`));
  check('标签页显示标题', (await evaluate(`__t.text('.tab.active .tab-title')`)) === 'GitHub');
  check('侧边栏条目显示', (await evaluate(`__t.text('.entry-item .entry-name')`)) === 'GitHub');
  await shot('03-editor');

  // 6. 收藏 + 第二条（银行卡）
  await evaluate(`__t.click('.star-btn')`);
  await evaluate(`__t.click('#btn-new-entry')`);
  await sleep(200);
  await evaluate(`__t.set('#f-title', '招商银行储蓄卡')`);
  await evaluate(`__t.change('.entry-editor select', '银行卡')`);
  await sleep(300);
  await evaluate(`__t.set('.entry-editor input[placeholder^="用户名"]', '6225 **** **** 1234')`);
  await evaluate(`__t.set('.entry-editor input.mono-input', 'card-pin-8899')`);
  await sleep(700);
  check('切换分类后图标/分组更新', (await evaluate(`__t.count('.entry-group')`)) === 2, 'groups=' + (await evaluate(`__t.count('.entry-group')`)));
  check('两个标签页', (await evaluate(`__t.count('.tab')`)) === 2);
  await shot('04-two-entries');

  // 7. 标签页切换
  await evaluate(`document.querySelectorAll('.tab')[0].click()`);
  await sleep(250);
  check('切换标签页显示 GitHub', (await evaluate(`document.querySelector('#f-title').value`)) === 'GitHub');
  await evaluate(`document.querySelectorAll('.tab')[1].click()`);
  await sleep(250);
  check('切换回银行卡标签', (await evaluate(`document.querySelector('#f-title').value`)) === '招商银行储蓄卡');

  // 8. 搜索
  await evaluate(`__t.set('#search-input', 'github')`);
  await sleep(200);
  check('搜索过滤', (await evaluate(`__t.count('.entry-item')`)) === 1, 'items=' + (await evaluate(`__t.count('.entry-item')`)));
  await evaluate(`__t.set('#search-input', '不存在xyz')`);
  await sleep(200);
  check('搜索无结果提示', (await evaluate(`__t.text('.empty-hint')`)) === '没有匹配的条目');
  await evaluate(`__t.set('#search-input', '')`);
  await sleep(200);
  check('清空搜索恢复列表', (await evaluate(`__t.count('.entry-item')`)) === 2);

  // 9. 收藏视图
  await evaluate(`__t.click('.activity-btn[data-activity="favorites"]')`);
  await sleep(250);
  check('收藏视图仅显示 1 条', (await evaluate(`__t.count('.entry-item')`)) === 1);
  check('收藏视图侧边栏标题', (await evaluate(`__t.text('#sidebar-title')`)) === '收藏');
  await shot('05-favorites');

  // 10. 生成器
  await evaluate(`__t.click('.activity-btn[data-activity="generator"]')`);
  await sleep(300);
  const gen16 = await evaluate(`__t.text('#gen-output')`);
  check('生成器默认 16 位', gen16.length === 16, gen16);
  await evaluate(`__t.set('#gen-length', '28')`);
  await sleep(200);
  const gen28 = await evaluate(`__t.text('#gen-output')`);
  check('生成器长度调整生效', gen28.length === 28, String(gen28.length));
  check('生成器包含符号', /[!@#$%^&*()\-_=+\[\]{};:,.?/~]/.test(gen28));
  await evaluate(`__t.click('#gen-copy')`);
  await sleep(250);
  check('复制提示出现', (await evaluate(`__t.text('#toast')`)).includes('已复制密码'), await evaluate(`__t.text('#toast')`));
  await shot('06-generator');
  // 取消全部字符类型时保留最后一种
  await evaluate(`__t.click('#gen-upper'); __t.click('#gen-lower'); __t.click('#gen-digit');`);
  await sleep(250);
  const onlySymbol = await evaluate(`__t.text('#gen-output')`);
  check('仅剩符号时仍可生成', onlySymbol.length === 28 && !/[a-zA-Z0-9]/.test(onlySymbol), onlySymbol);
  await evaluate(`__t.click('#gen-upper'); __t.click('#gen-lower'); __t.click('#gen-digit');`);
  await sleep(200);

  // 11. 修改主密码
  await evaluate(`__t.click('#btn-change-password')`);
  await sleep(200);
  check('修改主密码弹窗打开', await evaluate(`__t.visible('#modal-password')`));
  await evaluate(`__t.set('#cp-old', 'wrong-old-pass')`);
  await evaluate(`__t.set('#cp-new', 'NewMaster#2026')`);
  await evaluate(`__t.set('#cp-confirm', 'NewMaster#2026')`);
  await evaluate(`document.querySelector('#change-password-form button[type="submit"]').click()`);
  await sleep(800);
  check('旧密码错误提示', (await evaluate(`__t.text('#cp-error')`)) === '当前主密码不正确', await evaluate(`__t.text('#cp-error')`));
  await shot('07-change-password');
  await evaluate(`__t.set('#cp-old', 'Master#2026')`);
  await evaluate(`document.querySelector('#change-password-form button[type="submit"]').click()`);
  await sleep(900);
  check('修改主密码成功关闭弹窗', !(await evaluate(`__t.visible('#modal-password')`)) && (await evaluate(`__t.text('#toast')`)) === '主密码已修改', await evaluate(`__t.text('#toast')`));

  // 12. 锁定
  await evaluate(`__t.click('#btn-lock')`);
  await sleep(800);
  check('锁定后回到输入主密码界面', (await evaluate(`__t.visible('#gate')`)) && (await evaluate(`__t.text('#gate-title')`)) === '输入主密码');
  check('锁定后清除界面敏感数据', (await evaluate(`__t.count('.entry-item')`)) === 0 && (await evaluate(`document.querySelector('#tab-content').children.length`)) === 0);
  await shot('08-lock');

  // 13. 错误密码
  await evaluate(`__t.set('#gate-password', 'Master#2026')`);
  await evaluate(`__t.click('#gate-submit')`);
  await sleep(900);
  check('旧主密码失效', (await evaluate(`__t.text('#gate-error')`)) === '主密码错误，请重试', await evaluate(`__t.text('#gate-error')`));
  await shot('09-wrong-password');

  // 14. 新密码解锁，数据完整
  await evaluate(`__t.set('#gate-password', 'NewMaster#2026')`);
  await evaluate(`__t.click('#gate-submit')`);
  await sleep(900);
  check('新主密码解锁成功', await evaluate(`__t.visible('#app')`));
  check('解锁后数据完整（2 条）', (await evaluate(`__t.count('.entry-item')`)) === 2, 'items=' + (await evaluate(`__t.count('.entry-item')`)));
  await shot('10-unlocked');

  // 15. 删除条目
  await evaluate(`document.querySelectorAll('.entry-item')[0].click()`);
  await sleep(250);
  await evaluate(`__t.click('.danger-btn.sm')`);
  await sleep(200);
  check('删除确认弹窗出现', await evaluate(`__t.visible('#modal-confirm')`));
  await shot('11-delete-confirm');
  await evaluate(`__t.click('#confirm-ok')`);
  await sleep(700);
  check('删除后剩 1 条', (await evaluate(`__t.count('.entry-item')`)) === 1, 'items=' + (await evaluate(`__t.count('.entry-item')`)));
  await shot('12-after-delete');

  // 16. 文件加密检查
  const vaultRaw = fs.readFileSync(vaultFile, 'utf8');
  check('vault 文件存在且为密文', vaultRaw.includes('aes-256-gcm') && !vaultRaw.includes('GitHub') && !vaultRaw.includes('P@ssw0rd') && !vaultRaw.includes('6225'));
  if (process.platform !== 'win32') {
    const fileMode = (fs.statSync(vaultFile).mode & 0o777).toString(8);
    check('vault 文件权限 600', fileMode === '600', fileMode);
  }

  check('无渲染层 JS 错误', consoleErrors.length === 0, consoleErrors.join(' | '));
} catch (err) {
  results.push('FAIL 测试执行异常 :: ' + (err && err.stack ? err.stack : String(err)));
  process.exitCode = 1;
} finally {
  if (ws) {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
  child.kill('SIGTERM');
  await sleep(300);
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    // 临时目录清理失败不影响测试结论
  }
}

const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(results.join('\n'));
console.log(`\nui.test.mjs: ${results.length - failed} 通过，${failed} 失败`);
console.log(`界面截图目录: ${SHOTS}`);
