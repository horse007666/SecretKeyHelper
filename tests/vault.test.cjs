'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore, VaultError } = require(path.join(__dirname, '..', 'src', 'main', 'vault.js'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-vault-test-'));
const vaultPath = path.join(dir, 'vault.json');
const store = new VaultStore(vaultPath);

try {
  // 创建前不存在
  assert.strictEqual(store.exists(), false);

  // 创建密码库
  const payload = store.create('master-pass-123');
  assert.strictEqual(store.exists(), true);
  assert.deepStrictEqual(payload.entries, []);

  // 磁盘文件不包含主密码明文和明文结构
  const raw = fs.readFileSync(vaultPath, 'utf8');
  assert.ok(!raw.includes('master-pass-123'), '主密码明文泄露到文件中');
  assert.ok(!raw.includes('entries'), '明文数据结构泄露到文件中');

  // 主密码过短被拒绝
  const storeShort = new VaultStore(path.join(dir, 'short.json'));
  assert.throws(
    () => storeShort.create('short'),
    (err) => err instanceof VaultError && err.code === 'PASSWORD_TOO_SHORT'
  );

  // 保存条目后文件中不包含条目明文
  const entries = [
    {
      id: 'a',
      title: 'GitHub',
      username: 'me',
      password: 's3cret!',
      category: '登录',
      notes: 'note',
      favorite: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ];
  store.save(entries);
  assert.ok(!fs.readFileSync(vaultPath, 'utf8').includes('s3cret!'), '条目密码明文泄露到文件中');

  // 错误密码无法解锁
  const storeReload = new VaultStore(vaultPath);
  assert.throws(
    () => storeReload.unlock('wrong-password'),
    (err) => err instanceof VaultError && err.code === 'WRONG_PASSWORD'
  );

  // 正确密码解锁，数据一致
  const unlocked = storeReload.unlock('master-pass-123');
  assert.deepStrictEqual(unlocked.entries, entries);
  assert.strictEqual(storeReload.isUnlocked(), true);

  // 修改主密码后旧密码失效、新密码可解锁
  storeReload.changePassword('master-pass-123', 'new-master-456');
  const storeAfter = new VaultStore(vaultPath);
  assert.throws(
    () => storeAfter.unlock('master-pass-123'),
    (err) => err instanceof VaultError && err.code === 'WRONG_PASSWORD'
  );
  const afterChange = storeAfter.unlock('new-master-456');
  assert.deepStrictEqual(afterChange.entries, entries);

  // 锁定后无法保存
  storeAfter.lock();
  assert.strictEqual(storeAfter.isUnlocked(), false);
  assert.throws(
    () => storeAfter.save(entries),
    (err) => err instanceof VaultError && err.code === 'LOCKED'
  );

  console.log('vault.test.cjs: 全部通过');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
