const { withInfoPlist } = require('expo/config-plugins');

/**
 * Configures iOS background audio playback, local file sharing (for .irs & .js import),
 * and arbitrary HTTP/HTTPS transport security for self-hosted/custom music source URLs.
 */
module.exports = function withViperAudio(config) {
  return withInfoPlist(config, (cfg) => {
    const plist = cfg.modResults;

    const existingModes = Array.isArray(plist.UIBackgroundModes) ? plist.UIBackgroundModes : [];
    if (!existingModes.includes('audio')) {
      plist.UIBackgroundModes = [...existingModes, 'audio'];
    }

    plist.UIFileSharingEnabled = true;
    plist.LSSupportsOpeningDocumentsInPlace = true;
    plist.NSLocalNetworkUsageDescription =
      plist.NSLocalNetworkUsageDescription ||
      '用于连接局域网开发服务（Dev Client）以及自建 Navidrome / Subsonic 音乐库。';

    const existingBonjour = Array.isArray(plist.NSBonjourServices) ? plist.NSBonjourServices : [];
    const mergedBonjour = new Set([...existingBonjour, '_http._tcp', '_expo._tcp']);
    plist.NSBonjourServices = Array.from(mergedBonjour);

    plist.NSAppTransportSecurity = {
      ...(plist.NSAppTransportSecurity || {}),
      NSAllowsArbitraryLoads: true,
    };

    return cfg;
  });
};
