import {
  base64ToBytes,
  bytesToBase64,
  bufferFrom,
  lxBufferUtils,
  lxCryptoUtils,
  parseCurrentScriptInfo,
  utf8ToBytes,
  bytesToUtf8,
} from './lxUtils';

type RequestHandler = (payload: {
  source: string;
  action: string;
  info: Record<string, unknown>;
}) => Promise<unknown>;

interface SandboxInstance {
  initedJson: string;
  requestHandler: RequestHandler | null;
}

const instances = new Map<string, SandboxInstance>();
const logListeners = new Set<(event: { scriptId: string; message: string }) => void>();

function emitLog(scriptId: string, message: string) {
  for (const fn of logListeners) {
    fn({ scriptId, message });
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 48);
  }
}

export function addFallbackSandboxLogListener(
  fn: (event: { scriptId: string; message: string }) => void
): { remove: () => void } {
  logListeners.add(fn);
  return {
    remove: () => {
      logListeners.delete(fn);
    },
  };
}

export function loadFallbackScript(scriptId: string, scriptCode: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let initedPayload: Record<string, unknown> = { sources: {} };
    let capturedHandler: RequestHandler | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (err) {
        reject(err);
        return;
      }
      const initedJson = JSON.stringify(initedPayload);
      instances.set(scriptId, {
        initedJson,
        requestHandler: capturedHandler,
      });
      resolve(initedJson);
    };

    const EVENT_NAMES = {
      inited: 'inited',
      request: 'request',
      updateAlert: 'updateAlert',
    };

    const currentScriptInfo = parseCurrentScriptInfo(scriptCode);

    const lxApi = {
      version: '2.0.0',
      env: 'mobile',
      currentScriptInfo,
      EVENT_NAMES,
      on(eventName: string, handler: RequestHandler) {
        if (eventName === EVENT_NAMES.request && typeof handler === 'function') {
          capturedHandler = handler;
        }
      },
      send(eventName: string, data: Record<string, unknown>) {
        if (eventName === EVENT_NAMES.inited && data) {
          initedPayload = data;
          finish();
        }
        return Promise.resolve();
      },
      request(
        url: string,
        optionsOrCb:
          | Record<string, unknown>
          | ((err: Error | null, resp: unknown, body: unknown) => void),
        maybeCb?: (err: Error | null, resp: unknown, body: unknown) => void
      ) {
        const options = typeof optionsOrCb === 'function' ? {} : optionsOrCb || {};
        const callback = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb || (() => {});
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutMs = typeof options.timeout === 'number' ? options.timeout : 12000;
        const timer =
          controller && timeoutMs > 0
            ? setTimeout(() => controller.abort(), timeoutMs)
            : undefined;

        const method = String(options.method || 'GET').toUpperCase();
        const headers: Record<string, string> = {};
        if (options.headers && typeof options.headers === 'object') {
          for (const [k, v] of Object.entries(options.headers as Record<string, unknown>)) {
            headers[k] = String(v);
          }
        }

        let body: string | undefined;
        if (options.body !== undefined && method !== 'GET' && method !== 'HEAD') {
          if (typeof options.body === 'string') {
            body = options.body;
          } else {
            body = JSON.stringify(options.body);
            if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
              headers['Content-Type'] = 'application/json';
            }
          }
        } else if (options.form && typeof options.form === 'object') {
          body = Object.entries(options.form as Record<string, unknown>)
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            .join('&');
          if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
          }
        } else if (options.json && typeof options.json === 'object') {
          body = JSON.stringify(options.json);
          if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
            headers['Content-Type'] = 'application/json';
          }
        }

        fetch(url, {
          method,
          headers,
          body,
          signal: controller?.signal,
        })
          .then(async (res) => {
            const rawText = await res.text();
            let parsedBody: unknown = rawText;
            try {
              const trimmed = rawText.trim();
              if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                parsedBody = JSON.parse(trimmed);
              }
            } catch {
              // keep raw text
            }
            const respHeaders: Record<string, string> = {};
            if (res.headers && typeof res.headers.forEach === 'function') {
              res.headers.forEach((v, k) => {
                respHeaders[k] = v;
              });
            }
            if (!res.ok) {
              emitLog(scriptId, `[HTTP ${res.status}] ${safeHost(url)}`);
            }
            const respObj = {
              statusCode: res.status,
              headers: respHeaders,
              body: parsedBody,
              raw: rawText,
            };
            callback(null, respObj, parsedBody);
          })
          .catch((err) => {
            const normalized = err instanceof Error ? err : new Error(String(err));
            emitLog(scriptId, `[HTTP失败] ${safeHost(url)} -> ${normalized.message}`);
            callback(normalized, null, null);
          })
          .finally(() => {
            if (timer) clearTimeout(timer);
          });

        return () => controller?.abort();
      },
      utils: {
        buffer: lxBufferUtils,
        crypto: lxCryptoUtils,
        zlib: {
          inflate: (buf: unknown) => Promise.resolve(buf),
          deflate: (buf: unknown) => Promise.resolve(buf),
        },
      },
    };

    const sandboxConsole = {
      log: (...args: unknown[]) => emitLog(scriptId, `[INFO] ${args.map(String).join(' ')}`),
      warn: (...args: unknown[]) => emitLog(scriptId, `[WARN] ${args.map(String).join(' ')}`),
      error: (...args: unknown[]) => emitLog(scriptId, `[ERROR] ${args.map(String).join(' ')}`),
    };

    const bufferPolyfill = {
      from: bufferFrom,
      isBuffer: (x: unknown) => x instanceof Uint8Array,
      alloc: (n: number) => new Uint8Array(Math.max(0, n)),
      concat: (list: Uint8Array[]) => {
        const total = list.reduce((sum, a) => sum + a.length, 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const a of list) {
          out.set(a, offset);
          offset += a.length;
        }
        return out;
      },
    };

    const TextEncoderShim =
      typeof TextEncoder !== 'undefined'
        ? TextEncoder
        : class {
            encode(input = '') {
              return utf8ToBytes(String(input));
            }
          };

    const TextDecoderShim =
      typeof TextDecoder !== 'undefined'
        ? TextDecoder
        : class {
            decode(input?: Uint8Array) {
              return input ? bytesToUtf8(input) : '';
            }
          };

    const btoaPoly = (str: string) => bytesToBase64(utf8ToBytes(String(str)));
    const atobPoly = (b64: string) => bytesToUtf8(base64ToBytes(String(b64)));

    const sandboxFetch =
      typeof fetch !== 'undefined'
        ? async (input: RequestInfo | URL, init?: RequestInit) => {
            const urlStr = typeof input === 'string' ? input : input.toString();
            try {
              return await fetch(input, init);
            } catch (err) {
              const normalized = err instanceof Error ? err : new Error(String(err));
              emitLog(scriptId, `[fetch失败] ${safeHost(urlStr)} -> ${normalized.message}`);
              throw normalized;
            }
          }
        : undefined;

    const scopedGlobal: Record<string, unknown> = {
      lx: lxApi,
      console: sandboxConsole,
      Buffer: bufferPolyfill,
      btoa: btoaPoly,
      atob: atobPoly,
      fetch: sandboxFetch,
      URL: typeof URL !== 'undefined' ? URL : undefined,
      URLSearchParams: typeof URLSearchParams !== 'undefined' ? URLSearchParams : undefined,
      Uint8Array,
      ArrayBuffer,
      TextEncoder: TextEncoderShim,
      TextDecoder: TextDecoderShim,
      Promise,
      JSON,
      Object,
      Array,
      Number,
      String,
      Boolean,
      Error,
      TypeError,
      Math,
      Date,
      RegExp,
      Map,
      Set,
      encodeURIComponent,
      decodeURIComponent,
      encodeURI,
      decodeURI,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    };
    scopedGlobal.globalThis = scopedGlobal;

    try {
      const runner = new Function(
        'globalThis',
        'window',
        'self',
        'lx',
        'console',
        'Buffer',
        'btoa',
        'atob',
        'fetch',
        'TextEncoder',
        'TextDecoder',
        `"use strict";\n${scriptCode}`
      ) as (
        g: unknown,
        w: unknown,
        s: unknown,
        l: unknown,
        c: unknown,
        buf: unknown,
        b64e: unknown,
        b64d: unknown,
        f: unknown,
        te: unknown,
        td: unknown
      ) => void;

      runner(
        scopedGlobal,
        scopedGlobal,
        scopedGlobal,
        lxApi,
        sandboxConsole,
        bufferPolyfill,
        btoaPoly,
        atobPoly,
        sandboxFetch,
        TextEncoderShim,
        TextDecoderShim
      );
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    // Allow async initialization scripts (e.g. fetching remote config before calling send(inited))
    timeoutTimer = setTimeout(() => {
      finish();
    }, 3500);
  });
}

export async function callFallbackRequest(
  scriptId: string,
  source: string,
  action: string,
  info: Record<string, unknown>
): Promise<string> {
  const inst = instances.get(scriptId);
  if (!inst) {
    throw new Error(`音源脚本 '${scriptId}' 未激活`);
  }
  if (!inst.requestHandler) {
    throw new Error('音源脚本未注册 request 监听处理器');
  }
  const result = await inst.requestHandler({ source, action, info });
  return JSON.stringify(result === undefined ? null : result);
}

export function disposeFallbackScript(scriptId: string): void {
  instances.delete(scriptId);
}
