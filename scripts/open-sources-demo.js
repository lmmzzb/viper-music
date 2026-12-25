/**
 * @name 开放测试音源 (iTunes + Audius)
 * @description 使用 Apple iTunes Search API (30s 试听) 与 Audius 开放曲库 (整首免费) 验证搜索与播放链路
 * @version 1.0.0
 */
const { EVENT_NAMES, request, on, send } = globalThis.lx;

const httpJson = (url) =>
  new Promise((resolve, reject) => {
    request(url, { method: 'GET', timeout: 12000 }, (err, resp, body) => {
      if (err) return reject(err);
      resolve(typeof body === 'string' ? JSON.parse(body) : body);
    });
  });

on(EVENT_NAMES.request, ({ source, action, info }) => {
  if (action === 'search') {
    const q = encodeURIComponent(info.keyword || '');
    if (source === 'itunes') {
      return httpJson(
        `https://itunes.apple.com/search?term=${q}&media=music&entity=song&limit=20&country=hk`
      ).then((data) =>
        (data.results || [])
          .filter((it) => Boolean(it.previewUrl))
          .map((it) => ({
            id: String(it.trackId),
            name: it.trackName,
            singer: it.artistName,
            albumName: `${it.collectionName || ''} (30s 试听)`,
            duration: 30,
            img: it.artworkUrl100 ? it.artworkUrl100.replace('100x100bb', '600x600bb') : undefined,
            url: it.previewUrl,
          }))
      );
    }
    if (source === 'audius') {
      return httpJson(
        `https://api.audius.co/v1/tracks/search?query=${q}&app_name=viper_music`
      ).then((data) =>
        (data.data || []).map((it) => ({
          id: it.id,
          name: it.title,
          singer: it.user?.name || 'Audius Artist',
          albumName: 'Audius 开放曲库 (整首)',
          duration: it.duration || 0,
          img: it.artwork?.['480x480'] || it.artwork?.['150x150'],
          url: `https://api.audius.co/v1/tracks/${encodeURIComponent(it.id)}/stream?app_name=viper_music`,
        }))
      );
    }
  }

  if (action === 'musicUrl') {
    if (source === 'audius') {
      const id = info.musicInfo.id || info.musicInfo.songmid;
      return Promise.resolve(
        `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=viper_music`
      );
    }
    if (source === 'itunes') {
      const id = info.musicInfo.id || info.musicInfo.songmid;
      return httpJson(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&country=hk`).then(
        (data) => {
          const url = data.results?.[0]?.previewUrl;
          if (!url) throw new Error('未找到试听链接');
          return url;
        }
      );
    }
  }

  return Promise.reject(new Error(`不支持的操作: ${source} / ${action}`));
});

send(EVENT_NAMES.inited, {
  status: true,
  sources: {
    itunes: {
      name: 'Apple 试听 (脚本)',
      type: 'music',
      actions: ['search', 'musicUrl'],
      qualitys: ['128k', '320k'],
    },
    audius: {
      name: 'Audius 开放库 (脚本)',
      type: 'music',
      actions: ['search', 'musicUrl'],
      qualitys: ['128k', '320k'],
    },
  },
});
