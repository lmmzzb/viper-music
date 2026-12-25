import type { WebDavConfig } from '../types';

function encodeBasicAuth(username: string, password: string): string {
  const bytes = `${username}:${password}`;
  if (typeof globalThis.btoa === 'function') {
    const utf8 = unescape(encodeURIComponent(bytes));
    return `Basic ${globalThis.btoa(utf8)}`;
  }
  throw new Error('Base64 encoder unavailable');
}

function buildRemoteUrl(cfg: WebDavConfig, fileName = ''): string {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '');
  const dir = cfg.remoteDir.trim().replace(/^\/+|\/+$/g, '') || 'viper-music';
  return fileName ? `${base}/${dir}/${fileName}` : `${base}/${dir}/`;
}

export async function testWebDavConnection(cfg: WebDavConfig): Promise<void> {
  const dirUrl = buildRemoteUrl(cfg);
  const auth = encodeBasicAuth(cfg.username, cfg.password);
  const resp = await fetch(dirUrl, {
    method: 'PROPFIND',
    headers: {
      Authorization: auth,
      Depth: '0',
    },
  });
  if (resp.status === 404 || resp.status === 405) {
    const mk = await fetch(dirUrl, {
      method: 'MKCOL',
      headers: { Authorization: auth },
    });
    if (!mk.ok && mk.status !== 405) {
      throw new Error(`WebDAV 创建目录失败: HTTP ${mk.status}`);
    }
    return;
  }
  if (!resp.ok && resp.status !== 207) {
    throw new Error(`WebDAV 连接失败: HTTP ${resp.status}`);
  }
}

export async function uploadBackupToWebDav(cfg: WebDavConfig, jsonContent: string): Promise<void> {
  await testWebDavConnection(cfg);
  const fileUrl = buildRemoteUrl(cfg, 'viper-music-backup.json');
  const auth = encodeBasicAuth(cfg.username, cfg.password);
  const resp = await fetch(fileUrl, {
    method: 'PUT',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: jsonContent,
  });
  if (!resp.ok) {
    throw new Error(`WebDAV 上传备份失败: HTTP ${resp.status}`);
  }
}

export async function downloadBackupFromWebDav(cfg: WebDavConfig): Promise<string> {
  const fileUrl = buildRemoteUrl(cfg, 'viper-music-backup.json');
  const auth = encodeBasicAuth(cfg.username, cfg.password);
  const resp = await fetch(fileUrl, {
    method: 'GET',
    headers: { Authorization: auth },
  });
  if (!resp.ok) {
    throw new Error(`WebDAV 拉取备份失败: HTTP ${resp.status}`);
  }
  return resp.text();
}
