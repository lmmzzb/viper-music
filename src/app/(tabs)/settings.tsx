import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ViperAudio } from '../../../modules/viper-audio/src';
import { Palette } from '@/constants/theme';
import { testNavidromeConnection } from '@/core/source/navidrome';
import { SAMPLE_LX_SOURCE_SCRIPT } from '@/core/source/sampleSourceScript';
import { testWebDavConnection } from '@/core/sync/webdav';
import type { QualityType, TrackItem } from '@/core/types';
import { confirmAction, showNotice } from '@/core/ui/notify';
import { useDspStore } from '@/stores/useDspStore';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

function formatDeclaredSources(sourcesJson: string): string {
  try {
    const parsed = JSON.parse(sourcesJson) as { sources?: Record<string, unknown> };
    const keys = Object.keys(parsed.sources ?? {});
    return keys.length > 0 ? `支持源: ${keys.map((k) => k.toUpperCase()).join(' / ')}` : '未声明源标识';
  } catch {
    return '源信息解析异常';
  }
}

export default function SettingsScreen() {
  const {
    db,
    customSources,
    backendConfig,
    navidromeConfig,
    webDavConfig,
    sandboxLogs,
    saveCustomSourceScript,
    importCustomSourceFromUrl,
    importCustomSourceFiles,
    scanDocumentsSources,
    moveCustomSourcePriority,
    setAllCustomSourcesEnabled,
    toggleCustomSource,
    deleteCustomSource,
    setBackendConfig,
    setNavidromeConfig,
    syncNavidromePlaylists,
    setWebDavConfig,
    exportLocalBackupJson,
    importLocalBackupJson,
    importBackupFromFile,
    backupToWebDav,
    restoreFromWebDav,
    clearSandboxLogs,
    appendSandboxLog,
  } = useLibraryStore();

  const playTrack = usePlayerStore((s) => s.playTrack);
  const setPreferredQuality = usePlayerStore((s) => s.setPreferredQuality);

  const [scriptEditorOpen, setScriptEditorOpen] = useState(false);
  const [scriptText, setScriptText] = useState(SAMPLE_LX_SOURCE_SCRIPT);
  const [sourceUrlDraft, setSourceUrlDraft] = useState('');
  const [urlImporting, setUrlImporting] = useState(false);
  const [cacheBytes, setCacheBytes] = useState(() => ViperAudio.getCacheSizeBytes());
  const [syncing, setSyncing] = useState(false);
  const [navBusy, setNavBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [testSourceKey, setTestSourceKey] = useState('wy');
  const [testSongId, setTestSongId] = useState('');
  const [testQuality, setTestQuality] = useState<QualityType>('320k');

  const [backendDraft, setBackendDraft] = useState(backendConfig);
  const [navDraft, setNavDraft] = useState(navidromeConfig);
  const [webdavDraft, setWebdavDraft] = useState(webDavConfig);
  const [backupModalMode, setBackupModalMode] = useState<'export' | 'import' | null>(null);
  const [backupJsonDraft, setBackupJsonDraft] = useState('');

  const enabledScriptCount = customSources.filter((s) => s.enabled).length;

  const handleSaveScript = async () => {
    if (!scriptText.trim()) return;
    setImportError(null);
    try {
      const saved = await saveCustomSourceScript(scriptText);
      setScriptEditorOpen(false);
      showNotice(
        '脚本已保存',
        `已加载音源脚本「${saved.name} (${saved.version})」\n${formatDeclaredSources(saved.sourcesJson)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportError(msg);
      appendSandboxLog('import', `保存脚本失败: ${msg}`);
      showNotice('导入失败', msg);
    }
  };

  const handleImportFromUrl = async (targetUrl?: string, existingId?: string) => {
    const url = (targetUrl ?? sourceUrlDraft).trim();
    if (!url) {
      showNotice('提示', '请先粘贴音源脚本的 http/https 直链地址');
      return;
    }
    setImportError(null);
    setUrlImporting(true);
    try {
      const saved = await importCustomSourceFromUrl(url, existingId);
      if (!existingId) setSourceUrlDraft('');
      showNotice(
        existingId ? '脚本已更新' : '链接导入成功',
        `已加载「${saved.name} (${saved.version})」\n${formatDeclaredSources(saved.sourcesJson)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportError(msg);
      appendSandboxLog('import-url', `链接导入失败: ${msg}`);
      showNotice('导入失败', msg);
    } finally {
      setUrlImporting(false);
    }
  };

  const handleImportJs = async () => {
    setImportError(null);
    try {
      const { imported, failed } = await importCustomSourceFiles();
      if (imported.length === 0 && failed.length === 0) return;
      const lines = [
        imported.length > 0
          ? `成功导入 ${imported.length} 个:\n${imported.map((s) => `• ${s.name} (${formatDeclaredSources(s.sourcesJson)})`).join('\n')}`
          : '',
        failed.length > 0 ? `失败 ${failed.length} 个:\n${failed.join('\n')}` : '',
      ].filter(Boolean);
      if (failed.length > 0) {
        setImportError(failed.join('；'));
        failed.forEach((f) => appendSandboxLog('import', f));
      }
      showNotice('批量导入完成', lines.join('\n\n'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportError(msg);
      appendSandboxLog('import', `导入文件失败: ${msg}`);
      showNotice('导入失败', msg);
    }
  };

  const handleTestResolveAndPlay = async () => {
    const id = testSongId.trim();
    if (!id) {
      showNotice('提示', '请输入要测试的歌曲 ID / songmid / hash');
      return;
    }
    const src = testSourceKey.trim().toLowerCase() || 'wy';
    const track: TrackItem = {
      id: `${src}:${id}`,
      source: src,
      sourceId: id,
      title: `脚本测试 (${src.toUpperCase()} #${id})`,
      artist: '自定义音源解析',
      album: '脚本测试',
      durationMs: 0,
      qualities: ['128k', '320k', 'flac', 'flac24bit'],
    };
    await setPreferredQuality(testQuality);
    await playTrack(track);
  };

  const handleSaveBackend = () => {
    setBackendConfig(backendDraft);
    showNotice('已保存', '自建解析后端地址配置已更新');
  };

  const handleSaveNavidrome = () => {
    setNavidromeConfig(navDraft);
    showNotice('已保存', 'Navidrome / Subsonic 私有曲库配置已更新');
  };

  const handleTestNavidrome = async () => {
    setNavidromeConfig(navDraft);
    setNavBusy(true);
    try {
      const serverInfo = await testNavidromeConnection(navDraft);
      showNotice('连接成功', `已连通服务器: ${serverInfo}`);
    } catch (err) {
      showNotice('连接失败', err instanceof Error ? err.message : String(err));
    } finally {
      setNavBusy(false);
    }
  };

  const handleSyncNavidrome = async () => {
    const nextCfg = { ...navDraft, enabled: true };
    setNavDraft(nextCfg);
    setNavidromeConfig(nextCfg);
    setNavBusy(true);
    try {
      const res = await syncNavidromePlaylists();
      showNotice('同步完成', `已导入 ${res.playlistCount} 个歌单，共 ${res.trackCount} 首曲目`);
    } catch (err) {
      showNotice('同步失败', err instanceof Error ? err.message : String(err));
    } finally {
      setNavBusy(false);
    }
  };

  const handleWebDavTest = async () => {
    setWebDavConfig(webdavDraft);
    setSyncing(true);
    try {
      await testWebDavConnection(webdavDraft);
      showNotice('连接成功', 'WebDAV 服务与备份目录验证通过');
    } catch (err) {
      showNotice('连接失败', err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleWebDavBackup = async () => {
    setWebDavConfig(webdavDraft);
    setSyncing(true);
    try {
      await backupToWebDav();
      showNotice('备份成功', '歌单、我喜欢及蝰蛇调音预设已上传至 WebDAV');
    } catch (err) {
      showNotice('备份失败', err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleWebDavRestore = async () => {
    setWebDavConfig(webdavDraft);
    setSyncing(true);
    try {
      await restoreFromWebDav();
      if (db) {
        await useDspStore.getState().hydrate(db);
      }
      showNotice('恢复成功', '已从 WebDAV 合并同步歌单、我喜欢与音效预设');
    } catch (err) {
      showNotice('恢复失败', err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleScanDocumentsSources = async () => {
    try {
      const res = await scanDocumentsSources();
      if (res.failed.length > 0) {
        res.failed.forEach((f) => appendSandboxLog('documents', f));
      }
      showNotice(
        '目录扫描完成',
        `Documents/sources 目录:\n新增 ${res.imported} 个 / 更新 ${res.updated} 个 / 未变化 ${res.skipped} 个` +
          (res.failed.length > 0 ? `\n失败 ${res.failed.length} 个:\n${res.failed.join('\n')}` : '')
      );
    } catch (err) {
      showNotice('扫描失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportLocalBackup = async () => {
    try {
      const json = await exportLocalBackupJson();
      setBackupJsonDraft(json);
      setBackupModalMode('export');
    } catch (err) {
      showNotice('导出失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmImportBackupJson = async () => {
    if (!backupJsonDraft.trim()) return;
    try {
      await importLocalBackupJson(backupJsonDraft);
      if (db) {
        await useDspStore.getState().hydrate(db);
      }
      setBackupModalMode(null);
      setBackupJsonDraft('');
      showNotice('恢复成功', '已合并导入歌单、收藏、自定义调音预设与设备绑定');
    } catch (err) {
      showNotice('导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportBackupFile = async () => {
    try {
      const ok = await importBackupFromFile();
      if (!ok) return;
      if (db) {
        await useDspStore.getState().hydrate(db);
      }
      showNotice('恢复成功', '已从 JSON 备份文件合并导入歌单、收藏与调音预设');
    } catch (err) {
      showNotice('导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearCache = () => {
    ViperAudio.clearCache();
    setCacheBytes(ViperAudio.getCacheSizeBytes());
    showNotice('清理完成', '已清空音频缓存目录');
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>音源与系统设置</Text>

        {/* Custom LX JS Sources */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>
                聚合音源脚本池 ({enabledScriptCount}/{customSources.length} 已启用)
              </Text>
              <Text style={styles.cardSub}>
                支持多选导入 LX 兼容 .js 脚本；Web 预览时可一键停用第三方脚本以减少浏览器 CORS 报错日志
              </Text>
            </View>
          </View>

          {importError && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>导入报错: {importError}</Text>
            </View>
          )}

          <View style={styles.btnRow}>
            <Pressable onPress={() => void handleImportJs()} style={styles.primaryBtn}>
              <Ionicons name="document-text-outline" size={16} color={Palette.bg} />
              <Text style={styles.primaryBtnText}>批量导入 .js 脚本</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleScanDocumentsSources()}
              style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>扫描 Documents/sources</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setScriptText(SAMPLE_LX_SOURCE_SCRIPT);
                setScriptEditorOpen(true);
              }}
              style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>粘贴/新建脚本</Text>
            </Pressable>
          </View>
          <Text style={styles.cardSub}>
            iPhone 真机可将 .js 脚本放入「文件」App → ViPER Music → sources 目录一次，App 启动会自动挂载，覆盖重签不会丢失。
          </Text>

          <View style={styles.btnRow}>
            <TextInput
              value={sourceUrlDraft}
              onChangeText={setSourceUrlDraft}
              placeholder="粘贴 .js 脚本链接（https://example.com/source.js）"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { flex: 1 }]}
            />
            <Pressable
              disabled={urlImporting}
              onPress={() => void handleImportFromUrl()}
              style={styles.primaryBtn}>
              <Ionicons name="cloud-download-outline" size={16} color={Palette.bg} />
              <Text style={styles.primaryBtnText}>
                {urlImporting ? '拉取中...' : '从链接导入'}
              </Text>
            </Pressable>
          </View>

          {customSources.length > 0 && (
            <View style={styles.btnRow}>
              <Pressable
                onPress={() => void setAllCustomSourcesEnabled(true)}
                style={styles.miniActionBtn}>
                <Text style={styles.miniActionBtnText}>全部启用</Text>
              </Pressable>
              <Pressable
                onPress={() => void setAllCustomSourcesEnabled(false)}
                style={styles.miniActionBtn}>
                <Text style={[styles.miniActionBtnText, { color: Palette.warning }]}>
                  全部停用 (Web 静音)
                </Text>
              </Pressable>
            </View>
          )}

          {customSources.map((src, idx) => (
            <View key={src.id} style={styles.sourceItem}>
              <View style={styles.priorityCol}>
                <Text style={styles.priorityBadge}>#{idx + 1}</Text>
                <View style={styles.priorityBtns}>
                  <Pressable
                    hitSlop={6}
                    disabled={idx === 0}
                    onPress={() => void moveCustomSourcePriority(src.id, 'up')}>
                    <Ionicons
                      name="chevron-up"
                      size={16}
                      color={idx === 0 ? Palette.border : Palette.textSecondary}
                    />
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    disabled={idx === customSources.length - 1}
                    onPress={() => void moveCustomSourcePriority(src.id, 'down')}>
                    <Ionicons
                      name="chevron-down"
                      size={16}
                      color={idx === customSources.length - 1 ? Palette.border : Palette.textSecondary}
                    />
                  </Pressable>
                </View>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.sourceName}>
                  {src.name} <Text style={styles.versionTag}>{src.version}</Text>
                </Text>
                <Text numberOfLines={1} style={styles.sourceDesc}>
                  {formatDeclaredSources(src.sourcesJson)}
                  {src.sourceUrl ? ' · 链接订阅' : ''} · {src.description}
                </Text>
              </View>
              {src.sourceUrl ? (
                <Pressable
                  hitSlop={8}
                  disabled={urlImporting}
                  onPress={() => void handleImportFromUrl(src.sourceUrl, src.id)}>
                  <Ionicons name="refresh-outline" size={18} color={Palette.cyan} />
                </Pressable>
              ) : null}
              <Switch
                value={src.enabled}
                onValueChange={() => void toggleCustomSource(src.id)}
                trackColor={{ false: Palette.border, true: Palette.accent }}
              />
              <Pressable
                hitSlop={8}
                onPress={() =>
                  confirmAction(
                    '删除脚本',
                    `确定删除「${src.name}」吗？`,
                    () => deleteCustomSource(src.id),
                    '删除'
                  )
                }>
                <Ionicons name="trash-outline" size={18} color={Palette.danger} />
              </Pressable>
            </View>
          ))}

          {customSources.length > 0 && (
            <View style={styles.testBox}>
              <Text style={styles.testTitle}>快速测试脚本解析 (musicUrl-only 脚本专用)</Text>
              <Text style={styles.cardSub}>
                大多数 LX 脚本仅提供 musicUrl 取链而不含搜索；可在此直接输入平台和歌曲 ID/Hash 试听（Web 端受浏览器 CORS 限制，真机无此限制）
              </Text>
              <View style={styles.btnRow}>
                {(['wy', 'kw', 'tx', 'kg'] as const).map((k) => (
                  <Pressable
                    key={k}
                    onPress={() => setTestSourceKey(k)}
                    style={[styles.miniChip, testSourceKey === k && styles.miniChipActive]}>
                    <Text
                      style={[
                        styles.miniChipText,
                        testSourceKey === k && styles.miniChipTextActive,
                      ]}>
                      {k.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
                {(['128k', '320k', 'flac'] as QualityType[]).map((q) => (
                  <Pressable
                    key={q}
                    onPress={() => setTestQuality(q)}
                    style={[styles.miniChip, testQuality === q && styles.miniChipActive]}>
                    <Text
                      style={[
                        styles.miniChipText,
                        testQuality === q && styles.miniChipTextActive,
                      ]}>
                      {q}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.btnRow}>
                <TextInput
                  value={testSongId}
                  onChangeText={setTestSongId}
                  placeholder="填歌曲 ID / mid / hash（不是歌名，如 WY: 32507038）"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  style={[styles.input, { flex: 1 }]}
                />
                <Pressable onPress={() => void handleTestResolveAndPlay()} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>解析并播放</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>

        {/* Navidrome / Subsonic Private Lossless Library */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Navidrome / Subsonic 私有无损曲库</Text>
              <Text style={styles.cardSub}>
                直连自建 NAS / 电脑音乐库，支持 Token 鉴权、FLAC 原盘串流、结构化歌词与歌单导入
              </Text>
            </View>
            <Switch
              value={navDraft.enabled}
              onValueChange={(v) => {
                const next = { ...navDraft, enabled: v };
                setNavDraft(next);
                setNavidromeConfig(next);
              }}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>

          <TextInput
            value={navDraft.serverUrl}
            onChangeText={(t) => setNavDraft({ ...navDraft, serverUrl: t })}
            placeholder="服务器地址，如 http://192.168.1.10:4533"
            placeholderTextColor={Palette.textMuted}
            autoCapitalize="none"
            style={styles.input}
          />
          <TextInput
            value={navDraft.name}
            onChangeText={(t) => setNavDraft({ ...navDraft, name: t })}
            placeholder="显示名称（默认 Navidrome）"
            placeholderTextColor={Palette.textMuted}
            style={styles.input}
          />
          <View style={styles.btnRow}>
            <TextInput
              value={navDraft.username}
              onChangeText={(t) => setNavDraft({ ...navDraft, username: t })}
              placeholder="用户名"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
            />
            <TextInput
              value={navDraft.password}
              onChangeText={(t) => setNavDraft({ ...navDraft, password: t })}
              placeholder="密码"
              placeholderTextColor={Palette.textMuted}
              secureTextEntry
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
            />
          </View>
          <View style={styles.btnRow}>
            <Pressable onPress={handleSaveNavidrome} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>保存配置</Text>
            </Pressable>
            <Pressable
              disabled={navBusy}
              onPress={() => void handleTestNavidrome()}
              style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>{navBusy ? '处理中...' : '测试连接'}</Text>
            </Pressable>
            <Pressable
              disabled={navBusy}
              onPress={() => void handleSyncNavidrome()}
              style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>同步云端歌单</Text>
            </Pressable>
          </View>
        </View>

        {/* Direct Self-hosted Backend API */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View>
              <Text style={styles.cardTitle}>自建解析后端接口地址</Text>
              <Text style={styles.cardSub}>免脚本直连你的 RESTful 解析服务（/search /link /lyric）</Text>
            </View>
            <Switch
              value={backendDraft.enabled}
              onValueChange={(v) => {
                const next = { ...backendDraft, enabled: v };
                setBackendDraft(next);
                setBackendConfig(next);
              }}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>

          <TextInput
            value={backendDraft.baseUrl}
            onChangeText={(t) => setBackendDraft({ ...backendDraft, baseUrl: t })}
            placeholder="后端地址，例如 http://192.168.1.10:9000"
            placeholderTextColor={Palette.textMuted}
            autoCapitalize="none"
            style={styles.input}
          />
          <View style={styles.btnRow}>
            <TextInput
              value={backendDraft.apiKeyHeader}
              onChangeText={(t) => setBackendDraft({ ...backendDraft, apiKeyHeader: t })}
              placeholder="鉴权 Header (默认 X-Request-Key)"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
            />
            <TextInput
              value={backendDraft.defaultSourceKey}
              onChangeText={(t) => setBackendDraft({ ...backendDraft, defaultSourceKey: t })}
              placeholder="默认源 wy"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              style={[styles.input, { width: 92 }]}
            />
          </View>
          <TextInput
            value={backendDraft.apiKey}
            onChangeText={(t) => setBackendDraft({ ...backendDraft, apiKey: t })}
            placeholder="接口密钥 / Token（可选）"
            placeholderTextColor={Palette.textMuted}
            secureTextEntry
            autoCapitalize="none"
            style={styles.input}
          />
          <Pressable onPress={handleSaveBackend} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>保存后端地址配置</Text>
          </Pressable>
        </View>

        {/* Local Backup & WebDAV Sync */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>数据备份与同步 (本地 JSON / WebDAV)</Text>
          <Text style={styles.cardSub}>同步歌单、我喜欢、自定义蝰蛇调音预设与设备记忆</Text>
          <View style={styles.btnRow}>
            <Pressable onPress={() => void handleExportLocalBackup()} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>导出备份 JSON</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setBackupJsonDraft('');
                setBackupModalMode('import');
              }}
              style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>粘贴 JSON 恢复</Text>
            </Pressable>
            <Pressable onPress={() => void handleImportBackupFile()} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>从 .json 文件恢复</Text>
            </Pressable>
          </View>
          <TextInput
            value={webdavDraft.serverUrl}
            onChangeText={(t) => setWebdavDraft({ ...webdavDraft, serverUrl: t })}
            placeholder="WebDAV 地址（如 https://dav.jianguoyun.com/dav）"
            placeholderTextColor={Palette.textMuted}
            autoCapitalize="none"
            style={styles.input}
          />
          <View style={styles.btnRow}>
            <TextInput
              value={webdavDraft.username}
              onChangeText={(t) => setWebdavDraft({ ...webdavDraft, username: t })}
              placeholder="账号"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
            />
            <TextInput
              value={webdavDraft.password}
              onChangeText={(t) => setWebdavDraft({ ...webdavDraft, password: t })}
              placeholder="应用密码"
              placeholderTextColor={Palette.textMuted}
              secureTextEntry
              autoCapitalize="none"
              style={[styles.input, { flex: 1 }]}
            />
          </View>
          <View style={styles.btnRow}>
            <Pressable disabled={syncing} onPress={() => void handleWebDavTest()} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>测试连接</Text>
            </Pressable>
            <Pressable disabled={syncing} onPress={() => void handleWebDavBackup()} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>上传备份</Text>
            </Pressable>
            <Pressable disabled={syncing} onPress={() => void handleWebDavRestore()} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>云端拉取</Text>
            </Pressable>
          </View>
        </View>

        {/* Audio Cache & Sandbox Logs */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View>
              <Text style={styles.cardTitle}>音频缓存管理</Text>
              <Text style={styles.cardSub}>当前占用 {(cacheBytes / (1024 * 1024)).toFixed(1)} MB</Text>
            </View>
            <Pressable onPress={handleClearCache} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>清空缓存</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>音源沙盒调试日志 ({sandboxLogs.length})</Text>
            <Pressable onPress={clearSandboxLogs}>
              <Text style={{ color: Palette.textSecondary, fontSize: 12 }}>清空</Text>
            </Pressable>
          </View>
          {sandboxLogs.length === 0 ? (
            <Text style={styles.cardSub}>暂无日志</Text>
          ) : (
            sandboxLogs.slice(0, 25).map((log) => (
              <Text key={log.id} selectable style={styles.logLine}>
                [{log.time}] ({log.scriptId}) {log.message}
              </Text>
            ))
          )}
        </View>
      </ScrollView>

      <Modal visible={scriptEditorOpen} animationType="slide" onRequestClose={() => setScriptEditorOpen(false)}>
        <SafeAreaView style={styles.editorModal}>
          <View style={styles.editorHeader}>
            <Pressable onPress={() => setScriptEditorOpen(false)}>
              <Text style={{ color: Palette.textSecondary, fontSize: 15 }}>取消</Text>
            </Pressable>
            <Text style={styles.cardTitle}>编辑自定义源脚本</Text>
            <Pressable onPress={() => void handleSaveScript()}>
              <Text style={{ color: Palette.accent, fontSize: 15, fontWeight: '700' }}>保存加载</Text>
            </Pressable>
          </View>
          <TextInput
            value={scriptText}
            onChangeText={setScriptText}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.codeArea}
          />
        </SafeAreaView>
      </Modal>

      <Modal
        visible={backupModalMode !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setBackupModalMode(null)}>
        <View style={styles.backupMask}>
          <View style={styles.backupCard}>
            <Text style={styles.cardTitle}>
              {backupModalMode === 'export' ? '导出本地备份 JSON' : '粘贴 JSON 备份恢复'}
            </Text>
            <Text style={styles.cardSub}>
              {backupModalMode === 'export'
                ? '全选复制并保存到备忘录 / iCloud 文件，换手机时可一键恢复'
                : '粘贴此前导出的 ViPER Music 备份 JSON 内容'}
            </Text>
            <TextInput
              value={backupJsonDraft}
              onChangeText={setBackupJsonDraft}
              editable={backupModalMode === 'import'}
              multiline
              textAlignVertical="top"
              autoCapitalize="none"
              autoCorrect={false}
              selectTextOnFocus={backupModalMode === 'export'}
              placeholder={backupModalMode === 'import' ? '{"schemaVersion": 1, ...}' : ''}
              placeholderTextColor={Palette.textMuted}
              style={styles.backupJsonInput}
            />
            <View style={styles.btnRow}>
              <Pressable onPress={() => setBackupModalMode(null)} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>
                  {backupModalMode === 'export' ? '关闭' : '取消'}
                </Text>
              </Pressable>
              {backupModalMode === 'import' && (
                <Pressable
                  onPress={() => void handleConfirmImportBackupJson()}
                  style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>立即合并恢复</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Palette.bg },
  content: { padding: 16, gap: 14, paddingBottom: 36 },
  heading: { color: Palette.text, fontSize: 22, fontWeight: '800' },
  card: {
    backgroundColor: Palette.surface,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  cardTitle: { color: Palette.text, fontSize: 15, fontWeight: '700' },
  cardSub: { color: Palette.textSecondary, fontSize: 12 },
  btnRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  primaryBtnText: { color: Palette.bg, fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  secondaryBtnText: { color: Palette.text, fontSize: 13, fontWeight: '600' },
  sourceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  sourceName: { color: Palette.text, fontSize: 14, fontWeight: '600' },
  priorityCol: { alignItems: 'center', width: 34 },
  priorityBadge: { color: Palette.accent, fontSize: 10, fontWeight: '800' },
  priorityBtns: { flexDirection: 'row', gap: 2 },
  versionTag: { color: Palette.cyan, fontSize: 11 },
  sourceDesc: { color: Palette.textSecondary, fontSize: 11 },
  input: {
    backgroundColor: Palette.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Palette.text,
    fontSize: 13,
  },
  logLine: { color: Palette.textSecondary, fontSize: 11, fontFamily: 'monospace' },
  editorModal: { flex: 1, backgroundColor: Palette.bg, padding: 14, gap: 10 },
  editorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  codeArea: {
    flex: 1,
    backgroundColor: Palette.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.border,
    padding: 12,
    color: Palette.text,
    fontSize: 12,
  },
  errorBox: {
    backgroundColor: 'rgba(255, 92, 122, 0.14)',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: Palette.danger,
  },
  errorText: { color: Palette.danger, fontSize: 12 },
  testBox: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
    gap: 8,
  },
  testTitle: { color: Palette.text, fontSize: 13, fontWeight: '700' },
  miniChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  miniChipActive: { backgroundColor: Palette.accentDim, borderColor: Palette.accent },
  miniChipText: { color: Palette.textSecondary, fontSize: 11, fontWeight: '600' },
  miniChipTextActive: { color: Palette.accent },
  miniActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  miniActionBtnText: { color: Palette.cyan, fontSize: 11, fontWeight: '600' },
  backupMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  backupCard: {
    backgroundColor: Palette.surface,
    borderRadius: 16,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  backupJsonInput: {
    backgroundColor: Palette.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    padding: 12,
    color: Palette.text,
    fontSize: 12,
    minHeight: 180,
    maxHeight: 280,
    fontFamily: 'monospace',
  },
});
