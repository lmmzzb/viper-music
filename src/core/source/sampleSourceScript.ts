export const SAMPLE_LX_SOURCE_SCRIPT = `/**
 * @name 自建音源脚本模板 (LX v2 兼容)
 * @description 将 API_BASE 替换为你的后端解析服务地址；支持 musicUrl / search / lyric / pic
 * @version 1.0.0
 */
const { EVENT_NAMES, request, on, send } = globalThis.lx;

const API_BASE = 'https://your-music-api.example.com';

const httpJson = (url, options = {}) => new Promise((resolve, reject) => {
  request(url, options, (err, resp, body) => {
    if (err) return reject(err);
    resolve(body);
  });
});

on(EVENT_NAMES.request, ({ source, action, info }) => {
  switch (action) {
    case 'musicUrl': {
      const id = info.musicInfo.songmid || info.musicInfo.id;
      return httpJson(API_BASE + '/link/' + source + '/' + id + '/' + (info.type || '320k'))
        .then((res) => {
          if (typeof res === 'string') return res;
          if (res && res.url) return res;
          throw new Error('后端未返回有效的播放地址');
        });
    }
    case 'search': {
      return httpJson(API_BASE + '/search?source=' + source + '&keyword=' + encodeURIComponent(info.keyword || ''));
    }
    case 'lyric': {
      const id = info.musicInfo.songmid || info.musicInfo.id;
      return httpJson(API_BASE + '/lyric/' + source + '/' + id);
    }
    case 'pic': {
      const id = info.musicInfo.songmid || info.musicInfo.id;
      return httpJson(API_BASE + '/pic/' + source + '/' + id);
    }
    default:
      return Promise.reject(new Error('Unsupported action: ' + action));
  }
});

send(EVENT_NAMES.inited, {
  sources: {
    wy: { name: '网易云接口', type: 'music', actions: ['musicUrl', 'search', 'lyric', 'pic'], qualitys: ['128k', '320k', 'flac'] },
    kw: { name: '酷我接口', type: 'music', actions: ['musicUrl', 'search', 'lyric', 'pic'], qualitys: ['128k', '320k', 'flac'] }
  }
});
`;
