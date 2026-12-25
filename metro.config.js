const { getDefaultConfig } = require('expo/metro-config');

const ALLOWED_PROXY_HOSTS = new Set([
  'music.163.com',
  'c.y.qq.com',
  'songsearch.kugou.com',
  'search.kuwo.cn',
  'api.audius.co',
]);

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, metroServer) => {
  const enhancedMiddleware = enhanceMiddleware
    ? enhanceMiddleware(middleware, metroServer)
    : middleware;

  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

    // Dev-only proxy for Web preview of mobile music search/lyric metadata APIs
    if (req.url && req.url.startsWith('/__music_proxy?')) {
      const parsed = new URL(req.url, 'http://localhost');
      const target = parsed.searchParams.get('url');
      if (!target) {
        res.statusCode = 400;
        res.end('Missing url param');
        return;
      }

      let targetUrl;
      try {
        targetUrl = new URL(target);
      } catch {
        res.statusCode = 400;
        res.end('Invalid url');
        return;
      }

      if (!ALLOWED_PROXY_HOSTS.has(targetUrl.hostname)) {
        res.statusCode = 403;
        res.end('Host not allowlisted');
        return;
      }

      fetch(targetUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Referer: `${targetUrl.protocol}//${targetUrl.hostname}/`,
        },
      })
        .then(async (upstream) => {
          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader(
            'Content-Type',
            upstream.headers.get('content-type') || 'text/plain; charset=utf-8'
          );
          res.end(text);
        })
        .catch((err) => {
          res.statusCode = 502;
          res.end(String(err));
        });
      return;
    }

    return enhancedMiddleware(req, res, next);
  };
};

module.exports = config;
