import CryptoKit
import ExpoModulesCore
import Foundation
import JavaScriptCore

private final class ScriptContextRunner: @unchecked Sendable {
  let scriptId: String
  let queue: DispatchQueue
  let context: JSContext
  let session: URLSession
  var pendingRequests: [String: (Result<String, Error>) -> Void] = [:]
  var timers: [String: DispatchWorkItem] = [:]
  var initedCompletion: ((Result<String, Error>) -> Void)?
  var onLog: ((String, String) -> Void)?

  init(scriptId: String, onLog: @escaping (String, String) -> Void) {
    self.scriptId = scriptId
    self.onLog = onLog
    self.queue = DispatchQueue(label: "com.vipermusic.sandbox.\(scriptId)")
    self.context = JSContext()!

    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = 20
    cfg.timeoutIntervalForResource = 30
    self.session = URLSession(configuration: cfg)

    installPreloadEnvironment()
  }

  private func installPreloadEnvironment() {
    context.exceptionHandler = { [weak self] _, exception in
      guard let self = self else { return }
      let msg = exception?.toString() ?? "Unknown JS sandbox error"
      self.onLog?(self.scriptId, "[JS Exception] \(msg)")
    }

    let logFn: @convention(block) (String, String) -> Void = { [weak self] level, msg in
      guard let self = self else { return }
      self.onLog?(self.scriptId, "[\(level)] \(msg)")
    }
    context.setObject(logFn, forKeyedSubscript: "__lxLog" as NSString)

    let initedFn: @convention(block) (String) -> Void = { [weak self] payloadJson in
      guard let self = self else { return }
      self.queue.async {
        if let completion = self.initedCompletion {
          self.initedCompletion = nil
          completion(.success(payloadJson))
        }
      }
    }
    context.setObject(initedFn, forKeyedSubscript: "__lxOnInited" as NSString)

    let resolveFn: @convention(block) (String, String) -> Void = { [weak self] reqId, jsonResult in
      guard let self = self else { return }
      self.queue.async {
        if let cb = self.pendingRequests.removeValue(forKey: reqId) {
          cb(.success(jsonResult))
        }
      }
    }
    context.setObject(resolveFn, forKeyedSubscript: "__lxResolve" as NSString)

    let rejectFn: @convention(block) (String, String) -> Void = { [weak self] reqId, errMsg in
      guard let self = self else { return }
      self.queue.async {
        if let cb = self.pendingRequests.removeValue(forKey: reqId) {
          cb(.failure(NSError(domain: "LxSandbox", code: -1, userInfo: [NSLocalizedDescriptionKey: errMsg])))
        }
      }
    }
    context.setObject(rejectFn, forKeyedSubscript: "__lxReject" as NSString)

    let md5Fn: @convention(block) (String) -> String = { input in
      let digest = Insecure.MD5.hash(data: Data(input.utf8))
      return digest.map { String(format: "%02x", $0) }.joined()
    }
    context.setObject(md5Fn, forKeyedSubscript: "__lxMd5" as NSString)

    let btoaFn: @convention(block) (String) -> String = { input in
      return Data(input.utf8).base64EncodedString()
    }
    context.setObject(btoaFn, forKeyedSubscript: "__lxBtoa" as NSString)

    let atobFn: @convention(block) (String) -> String = { input in
      guard let data = Data(base64Encoded: input), let str = String(data: data, encoding: .utf8) else {
        return ""
      }
      return str
    }
    context.setObject(atobFn, forKeyedSubscript: "__lxAtob" as NSString)

    let httpReqFn: @convention(block) (String, String, String) -> Void = { [weak self] cbId, urlStr, optionsJson in
      self?.performHttpRequest(cbId: cbId, urlStr: urlStr, optionsJson: optionsJson)
    }
    context.setObject(httpReqFn, forKeyedSubscript: "__lxNativeHttp" as NSString)

    let setTimeoutFn: @convention(block) (String, Double) -> Void = { [weak self] timerId, delayMs in
      guard let self = self else { return }
      let clampedSec = max(0.0, min(delayMs, 60_000.0) / 1000.0)
      let work = DispatchWorkItem { [weak self] in
        guard let self = self else { return }
        self.timers.removeValue(forKey: timerId)
        if let fn = self.context.objectForKeyedSubscript("__lxFireTimer") {
          fn.call(withArguments: [timerId])
        }
      }
      self.queue.async {
        self.timers[timerId] = work
        self.queue.asyncAfter(deadline: .now() + clampedSec, execute: work)
      }
    }
    context.setObject(setTimeoutFn, forKeyedSubscript: "__lxSetTimeout" as NSString)

    let clearTimeoutFn: @convention(block) (String) -> Void = { [weak self] timerId in
      guard let self = self else { return }
      self.queue.async {
        self.timers.removeValue(forKey: timerId)?.cancel()
      }
    }
    context.setObject(clearTimeoutFn, forKeyedSubscript: "__lxClearTimeout" as NSString)

    let preloadScript = """
    (function() {
      var handlers = {};
      var httpCallbacks = {};
      var timerCallbacks = {};
      var cbCounter = 0;
      var timerCounter = 0;

      globalThis.btoa = function(s) { return __lxBtoa(String(s)); };
      globalThis.atob = function(s) { return __lxAtob(String(s)); };
      globalThis.window = globalThis;
      globalThis.self = globalThis;

      globalThis.__lxFireTimer = function(timerId) {
        var fn = timerCallbacks[timerId];
        if (!fn) return;
        delete timerCallbacks[timerId];
        try { fn(); } catch (e) { __lxLog('ERROR', e && e.message ? String(e.message) : String(e)); }
      };
      globalThis.setTimeout = function(fn, delay) {
        var id = String(++timerCounter);
        timerCallbacks[id] = typeof fn === 'function' ? fn : function() {};
        __lxSetTimeout(id, Number(delay) || 0);
        return id;
      };
      globalThis.clearTimeout = function(id) {
        var key = String(id);
        delete timerCallbacks[key];
        __lxClearTimeout(key);
      };
      globalThis.fetch = function(url, init) {
        return new Promise(function(resolve, reject) {
          var opts = Object.assign({ method: 'GET' }, init || {});
          globalThis.lx.request(String(url), opts, function(err, resp) {
            if (err) return reject(err);
            var rawText = resp && typeof resp.raw === 'string' ? resp.raw : JSON.stringify(resp ? resp.body : '');
            resolve({
              ok: resp && resp.statusCode >= 200 && resp.statusCode < 300,
              status: resp ? resp.statusCode : 200,
              headers: {
                get: function(name) {
                  var h = (resp && resp.headers) || {};
                  var target = String(name).toLowerCase();
                  for (var k in h) { if (k.toLowerCase() === target) return h[k]; }
                  return null;
                }
              },
              text: function() { return Promise.resolve(rawText); },
              json: function() {
                try { return Promise.resolve(JSON.parse(rawText)); }
                catch (e) { return Promise.reject(e); }
              }
            });
          });
        });
      };

      globalThis.console = {
        log: function() { __lxLog('INFO', Array.prototype.slice.call(arguments).join(' ')); },
        warn: function() { __lxLog('WARN', Array.prototype.slice.call(arguments).join(' ')); },
        error: function() { __lxLog('ERROR', Array.prototype.slice.call(arguments).join(' ')); }
      };

      globalThis.__lxHttpCallback = function(cbId, errMsg, respJson) {
        var cb = httpCallbacks[cbId];
        if (!cb) return;
        delete httpCallbacks[cbId];
        if (errMsg) {
          cb(new Error(errMsg), null, null);
          return;
        }
        try {
          var resp = JSON.parse(respJson);
          var parsedBody = resp.body;
          try {
            if (typeof parsedBody === 'string' && (parsedBody.trim()[0] === '{' || parsedBody.trim()[0] === '[')) {
              parsedBody = JSON.parse(parsedBody);
            }
          } catch (_) {}
          resp.body = parsedBody;
          cb(null, resp, parsedBody);
        } catch (e) {
          cb(e, null, null);
        }
      };

      globalThis.__lxInvokeRequest = function(reqId, payloadJson) {
        try {
          var payload = JSON.parse(payloadJson);
          var handler = handlers['request'];
          if (!handler) {
            __lxReject(reqId, 'No request handler registered in script');
            return;
          }
          Promise.resolve(handler(payload))
            .then(function(res) {
              __lxResolve(reqId, JSON.stringify(res === undefined ? null : res));
            })
            .catch(function(err) {
              __lxReject(reqId, err && err.message ? String(err.message) : String(err));
            });
        } catch (e) {
          __lxReject(reqId, e && e.message ? String(e.message) : String(e));
        }
      };

      var EVENT_NAMES = {
        inited: 'inited',
        request: 'request',
        updateAlert: 'updateAlert'
      };

      globalThis.lx = {
        version: '2.0.0',
        env: 'mobile',
        currentScriptInfo: { name: '', description: '', version: '1.0.0', author: '', homepage: '', rawScript: '' },
        EVENT_NAMES: EVENT_NAMES,
        on: function(eventName, fn) {
          handlers[eventName] = fn;
        },
        send: function(eventName, data) {
          if (eventName === EVENT_NAMES.inited) {
            __lxOnInited(JSON.stringify(data || {}));
          }
          return Promise.resolve();
        },
        request: function(url, options, callback) {
          if (typeof options === 'function') {
            callback = options;
            options = {};
          }
          var cbId = String(++cbCounter);
          httpCallbacks[cbId] = callback || function() {};
          __lxNativeHttp(cbId, String(url), JSON.stringify(options || {}));
          return function cancel() {
            delete httpCallbacks[cbId];
          };
        },
        utils: {
          buffer: {
            from: function(str, enc) {
              if (enc === 'base64') return __lxAtob(String(str));
              return String(str);
            },
            bufToString: function(buf, fmt) {
              if (fmt === 'base64') return __lxBtoa(String(buf));
              return String(buf);
            }
          },
          crypto: {
            md5: function(str) { return __lxMd5(String(str)); },
            randomBytes: function(n) {
              var arr = [];
              for (var i = 0; i < (n || 0); i++) arr.push(Math.floor(Math.random() * 256));
              return arr;
            }
          }
        }
      };
    })();
    """
    context.evaluateScript(preloadScript)
  }

  private func performHttpRequest(cbId: String, urlStr: String, optionsJson: String) {
    guard let url = URL(string: urlStr) else {
      invokeHttpCallback(cbId: cbId, err: "Invalid URL: \(urlStr)", respJson: "")
      return
    }

    var req = URLRequest(url: url)
    if let data = optionsJson.data(using: .utf8),
       let opts = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      req.httpMethod = (opts["method"] as? String)?.uppercased() ?? "GET"
      if let timeoutMs = opts["timeout"] as? Double, timeoutMs > 0 {
        req.timeoutInterval = timeoutMs / 1000.0
      }
      if let headers = opts["headers"] as? [String: Any] {
        for (k, v) in headers {
          req.setValue("\(v)", forHTTPHeaderField: k)
        }
      }
      if let body = opts["body"] {
        if let bodyStr = body as? String {
          req.httpBody = bodyStr.data(using: .utf8)
        } else if JSONSerialization.isValidJSONObject(body),
                  let jsonBody = try? JSONSerialization.data(withJSONObject: body) {
          req.httpBody = jsonBody
          if req.value(forHTTPHeaderField: "Content-Type") == nil {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
          }
        }
      } else if let form = opts["form"] as? [String: Any] {
        var comps = URLComponents()
        comps.queryItems = form.map { URLQueryItem(name: $0.key, value: "\($0.value)") }
        req.httpBody = comps.percentEncodedQuery?.data(using: .utf8)
        if req.value(forHTTPHeaderField: "Content-Type") == nil {
          req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
      }
    }

    session.dataTask(with: req) { [weak self] data, response, error in
      guard let self = self else { return }
      if let error = error {
        self.invokeHttpCallback(cbId: cbId, err: error.localizedDescription, respJson: "")
        return
      }
      let httpResp = response as? HTTPURLResponse
      let statusCode = httpResp?.statusCode ?? 200
      let rawText = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
      var respHeaders: [String: String] = [:]
      if let allHeaders = httpResp?.allHeaderFields {
        for (k, v) in allHeaders {
          respHeaders["\(k)"] = "\(v)"
        }
      }
      let respObj: [String: Any] = [
        "statusCode": statusCode,
        "headers": respHeaders,
        "body": rawText,
        "raw": rawText,
      ]
      let jsonStr: String
      if let encoded = try? JSONSerialization.data(withJSONObject: respObj),
         let str = String(data: encoded, encoding: .utf8) {
        jsonStr = str
      } else {
        jsonStr = "{}"
      }
      self.invokeHttpCallback(cbId: cbId, err: nil, respJson: jsonStr)
    }.resume()
  }

  private func invokeHttpCallback(cbId: String, err: String?, respJson: String) {
    queue.async { [weak self] in
      guard let self = self else { return }
      if let fn = self.context.objectForKeyedSubscript("__lxHttpCallback") {
        let errArg: Any = err ?? NSNull()
        fn.call(withArguments: [cbId, errArg, respJson])
      }
    }
  }

  func load(scriptCode: String, completion: @escaping (Result<String, Error>) -> Void) {
    queue.async { [weak self] in
      guard let self = self else { return }
      self.initedCompletion = completion
      self.context.exception = nil
      if let rawJsonData = try? JSONSerialization.data(withJSONObject: ["rawScript": scriptCode]),
         let rawJsonStr = String(data: rawJsonData, encoding: .utf8) {
        self.context.evaluateScript("globalThis.lx.currentScriptInfo = Object.assign(globalThis.lx.currentScriptInfo, \(rawJsonStr));")
      }
      self.context.evaluateScript(scriptCode)

      if let exc = self.context.exception {
        let msg = exc.toString() ?? "JS syntax/runtime error"
        self.context.exception = nil
        if let pending = self.initedCompletion {
          self.initedCompletion = nil
          pending(.failure(NSError(domain: "LxSandbox", code: -4, userInfo: [NSLocalizedDescriptionKey: msg])))
          return
        }
      }

      // Timeout safety if script never calls send(EVENT_NAMES.inited, ...)
      self.queue.asyncAfter(deadline: .now() + 5.0) { [weak self] in
        guard let self = self else { return }
        if let pending = self.initedCompletion {
          self.initedCompletion = nil
          pending(.success("{\"sources\":{}}"))
        }
      }
    }
  }

  func invokeRequest(payloadJson: String, completion: @escaping (Result<String, Error>) -> Void) {
    let reqId = UUID().uuidString
    queue.async { [weak self] in
      guard let self = self else { return }
      self.pendingRequests[reqId] = completion
      if let fn = self.context.objectForKeyedSubscript("__lxInvokeRequest") {
        fn.call(withArguments: [reqId, payloadJson])
      } else {
        self.pendingRequests.removeValue(forKey: reqId)
        completion(.failure(NSError(domain: "LxSandbox", code: -2, userInfo: [NSLocalizedDescriptionKey: "Sandbox not initialized"])))
      }

      self.queue.asyncAfter(deadline: .now() + 25.0) { [weak self] in
        guard let self = self else { return }
        if let cb = self.pendingRequests.removeValue(forKey: reqId) {
          cb(.failure(NSError(domain: "LxSandbox", code: -3, userInfo: [NSLocalizedDescriptionKey: "Source script request timed out"])))
        }
      }
    }
  }
}

public final class LxSourceSandboxModule: Module, @unchecked Sendable {
  private var runners: [String: ScriptContextRunner] = [:]
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("LxSourceSandbox")

    Events("onSandboxLog")

    AsyncFunction("loadScript") { (scriptId: String, scriptCode: String, promise: Promise) in
      let runner = ScriptContextRunner(scriptId: scriptId) { [weak self] id, message in
        self?.sendEvent("onSandboxLog", [
          "scriptId": id,
          "message": message,
        ])
      }

      self.lock.lock()
      self.runners[scriptId] = runner
      self.lock.unlock()

      runner.load(scriptCode: scriptCode) { result in
        switch result {
        case .success(let initJson):
          promise.resolve(initJson)
        case .failure(let error):
          promise.reject(error)
        }
      }
    }

    AsyncFunction("callRequest") { (scriptId: String, source: String, action: String, infoJson: String, promise: Promise) in
      self.lock.lock()
      let runner = self.runners[scriptId]
      self.lock.unlock()

      guard let activeRunner = runner else {
        promise.reject("SANDBOX_NOT_FOUND", "Script '\(scriptId)' is not loaded")
        return
      }

      let infoObj: Any
      if let data = infoJson.data(using: .utf8),
         let parsed = try? JSONSerialization.jsonObject(with: data) {
        infoObj = parsed
      } else {
        infoObj = [:]
      }

      let payload: [String: Any] = [
        "source": source,
        "action": action,
        "info": infoObj,
      ]
      let payloadData = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data()
      let payloadJson = String(data: payloadData, encoding: .utf8) ?? "{}"

      activeRunner.invokeRequest(payloadJson: payloadJson) { result in
        switch result {
        case .success(let resJson):
          promise.resolve(resJson)
        case .failure(let error):
          promise.reject(error)
        }
      }
    }

    Function("disposeScript") { (scriptId: String) in
      self.lock.lock()
      self.runners.removeValue(forKey: scriptId)
      self.lock.unlock()
    }
  }
}
