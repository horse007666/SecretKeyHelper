'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VAULT_VERSION = 1;
const KDF_PARAMS = { N: 32768, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };

function deriveKey(password, salt) {
  return crypto.scryptSync(password, salt, KDF_PARAMS.keylen, {
    N: KDF_PARAMS.N,
    r: KDF_PARAMS.r,
    p: KDF_PARAMS.p,
    maxmem: KDF_PARAMS.maxmem
  });
}

function encryptPayload(key, payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    algo: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64')
  };
}

function decryptPayload(key, blob) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function buildVaultFile(password, payload) {
  const salt = crypto.randomBytes(16);
  const key = deriveKey(password, salt);
  const file = {
    version: VAULT_VERSION,
    kdf: { algo: 'scrypt', N: KDF_PARAMS.N, r: KDF_PARAMS.r, p: KDF_PARAMS.p, salt: salt.toString('base64') },
    cipher: encryptPayload(key, payload)
  };
  return { key, file };
}

class VaultError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

class VaultStore {
  constructor(vaultPath) {
    this.vaultPath = vaultPath;
    this.key = null;
  }

  exists() {
    return fs.existsSync(this.vaultPath);
  }

  isUnlocked() {
    return this.key !== null;
  }

  readFile() {
    try {
      return JSON.parse(fs.readFileSync(this.vaultPath, 'utf8'));
    } catch {
      throw new VaultError('VAULT_CORRUPTED');
    }
  }

  writeFile(file) {
    const tmp = `${this.vaultPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(file, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.vaultPath);
  }

  create(password) {
    if (this.exists()) throw new VaultError('VAULT_EXISTS');
    if (typeof password !== 'string' || password.length < 8) throw new VaultError('PASSWORD_TOO_SHORT');
    const now = new Date().toISOString();
    const payload = { entries: [], createdAt: now, updatedAt: now };
    const { key, file } = buildVaultFile(password, payload);
    fs.mkdirSync(path.dirname(this.vaultPath), { recursive: true });
    this.writeFile(file);
    this.key = key;
    return payload;
  }

  unlock(password) {
    if (!this.exists()) throw new VaultError('VAULT_NOT_FOUND');
    if (typeof password !== 'string') throw new VaultError('WRONG_PASSWORD');
    const file = this.readFile();
    const salt = Buffer.from(file.kdf.salt, 'base64');
    const key = deriveKey(password, salt);
    let payload;
    try {
      payload = decryptPayload(key, file.cipher);
    } catch {
      key.fill(0);
      throw new VaultError('WRONG_PASSWORD');
    }
    this.key = key;
    return payload;
  }

  save(entries) {
    if (!this.isUnlocked()) throw new VaultError('LOCKED');
    if (!Array.isArray(entries)) throw new VaultError('INVALID_DATA');
    const file = this.readFile();
    const payload = { entries, updatedAt: new Date().toISOString() };
    file.cipher = encryptPayload(this.key, payload);
    this.writeFile(file);
    return { ok: true, updatedAt: payload.updatedAt };
  }

  changePassword(oldPassword, newPassword) {
    if (!this.isUnlocked()) throw new VaultError('LOCKED');
    if (typeof newPassword !== 'string' || newPassword.length < 8) throw new VaultError('PASSWORD_TOO_SHORT');
    const file = this.readFile();
    const oldKey = deriveKey(oldPassword, Buffer.from(file.kdf.salt, 'base64'));
    let payload;
    try {
      payload = decryptPayload(oldKey, file.cipher);
    } catch {
      oldKey.fill(0);
      throw new VaultError('WRONG_PASSWORD');
    }
    oldKey.fill(0);
    const { key, file: next } = buildVaultFile(newPassword, payload);
    this.writeFile(next);
    this.key.fill(0);
    this.key = key;
    return { ok: true };
  }

  lock() {
    if (this.key) {
      this.key.fill(0);
      this.key = null;
    }
  }
}

module.exports = { VaultStore, VaultError };
