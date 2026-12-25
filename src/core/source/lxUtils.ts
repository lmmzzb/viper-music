import CryptoJS from 'crypto-js';

export interface LxCurrentScriptInfo {
  name: string;
  description: string;
  version: string;
  author: string;
  homepage: string;
  rawScript: string;
}

export function parseCurrentScriptInfo(scriptCode: string): LxCurrentScriptInfo {
  const grab = (tag: string) => {
    const m = scriptCode.match(new RegExp(`@${tag}\\s+(.*)`, 'i'));
    return m ? m[1].trim() : '';
  };
  return {
    name: grab('name') || '未命名自定义源',
    description: grab('description'),
    version: grab('version') || '1.0.0',
    author: grab('author'),
    homepage: grab('homepage'),
    rawScript: scriptCode,
  };
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function utf8ToBytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    }
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 0x3f];
    out += B64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const v0 = B64_CHARS.indexOf(clean[i]);
    const v1 = i + 1 < clean.length ? B64_CHARS.indexOf(clean[i + 1]) : 0;
    const v2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const v3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    out.push((v0 << 2) | (v1 >> 4));
    if (v2 >= 0) out.push(((v1 & 0x0f) << 4) | (v2 >> 2));
    if (v3 >= 0) out.push(((v2 & 0x03) << 6) | v3);
  }
  return new Uint8Array(out);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bufferFrom(input: unknown, encoding = 'utf8'): Uint8Array {
  if (input instanceof Uint8Array) return new Uint8Array(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (Array.isArray(input)) return new Uint8Array(input.map((n) => Number(n) & 0xff));
  const str = String(input ?? '');
  const enc = encoding.toLowerCase();
  if (enc === 'base64') return base64ToBytes(str);
  if (enc === 'hex') return hexToBytes(str);
  if (enc === 'latin1' || enc === 'binary') {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }
  return utf8ToBytes(str);
}

export function bufferToString(buf: unknown, format = 'utf8'): string {
  const bytes = buf instanceof Uint8Array ? buf : bufferFrom(buf, 'utf8');
  const fmt = format.toLowerCase();
  if (fmt === 'base64') return bytesToBase64(bytes);
  if (fmt === 'hex') return bytesToHex(bytes);
  if (fmt === 'latin1' || fmt === 'binary') {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }
  return bytesToUtf8(bytes);
}

function bytesToWordArray(bytes: Uint8Array): CryptoJS.lib.WordArray {
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >>> 2] = (words[i >>> 2] ?? 0) | (bytes[i] << (24 - (i % 4) * 8));
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

function wordArrayToBytes(wa: CryptoJS.lib.WordArray): Uint8Array {
  const len = wa.sigBytes;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = ((wa.words[i >>> 2] ?? 0) >>> (24 - (i % 4) * 8)) & 0xff;
  }
  return out;
}

export const lxBufferUtils = {
  from: bufferFrom,
  bufToString: bufferToString,
};

export const lxCryptoUtils = {
  md5(str: string | Uint8Array): string {
    if (typeof str === 'string') {
      return CryptoJS.MD5(str).toString(CryptoJS.enc.Hex);
    }
    return CryptoJS.MD5(bytesToWordArray(str)).toString(CryptoJS.enc.Hex);
  },
  randomBytes(size: number): Uint8Array {
    const out = new Uint8Array(Math.max(0, size));
    const webCrypto = globalThis.crypto;
    if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
      webCrypto.getRandomValues(out);
      return out;
    }
    for (let i = 0; i < out.length; i++) {
      out[i] = Math.floor(Math.random() * 256);
    }
    return out;
  },
  aesEncrypt(
    buffer: string | Uint8Array,
    mode: string,
    key: string | Uint8Array,
    iv?: string | Uint8Array
  ): Uint8Array {
    const dataWa = bytesToWordArray(bufferFrom(buffer));
    const keyWa = bytesToWordArray(bufferFrom(key));
    const ivWa = iv ? bytesToWordArray(bufferFrom(iv)) : undefined;
    const isEcb = mode.toLowerCase().includes('ecb');
    const encrypted = CryptoJS.AES.encrypt(dataWa, keyWa, {
      mode: isEcb ? CryptoJS.mode.ECB : CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
      iv: isEcb ? undefined : ivWa,
    });
    return wordArrayToBytes(encrypted.ciphertext);
  },
  rsaEncrypt(): Uint8Array {
    throw new Error('rsaEncrypt is not implemented in JS fallback sandbox');
  },
};
