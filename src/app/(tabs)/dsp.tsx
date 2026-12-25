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

import { HorizontalSlider } from '@/components/DspSlider';
import { EqCurveEditor } from '@/components/EqCurveEditor';
import { Palette } from '@/constants/theme';
import { confirmAction, showNotice } from '@/core/ui/notify';
import { useDspStore } from '@/stores/useDspStore';

const BASS_MODES = ['自然低音', '纯净低音+', '低音炮'] as const;
const CLARITY_MODES = ['自然', 'OZone+', 'XHiFi'] as const;

export default function DspStudioScreen() {
  const {
    config,
    bypassed,
    activePresetId,
    activeIrsId,
    presets,
    irsFiles,
    routeBindings,
    currentRoute,
    backendName,
    updateConfig,
    updateEqBand,
    toggleBypass,
    applyPreset,
    saveCurrentAsPreset,
    deletePreset,
    importIrsFile,
    selectIrsFile,
    bindCurrentRouteToPreset,
    unbindRoute,
    exportPresetJson,
    importPresetJson,
  } = useDspStore();

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [jsonModalMode, setJsonModalMode] = useState<'export' | 'import' | null>(null);
  const [jsonDraft, setJsonDraft] = useState('');

  const handleSavePreset = async () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const saved = await saveCurrentAsPreset(trimmed);
    setPresetName('');
    setSaveModalOpen(false);
    showNotice('已保存预设', `预设「${saved.name}」已保存，可随时绑定当前耳机设备。`);
  };

  const handleImportIrs = async () => {
    try {
      await importIrsFile();
    } catch (err) {
      showNotice('导入提示', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBindRoute = async () => {
    if (!activePresetId) {
      showNotice('提示', '请先选择或保存一个预设，再绑定到当前输出设备。');
      return;
    }
    await bindCurrentRouteToPreset(activePresetId);
    showNotice('设备记忆已保存', `下次连接「${currentRoute.deviceName}」时将自动启用当前预设。`);
  };

  const handleDeletePreset = (id: string, name: string) => {
    confirmAction('删除自定义预设', `确定删除「${name}」吗？`, () => deletePreset(id), '删除');
  };

  const handleOpenExportJson = () => {
    const target = presets.find((p) => p.id === activePresetId) ?? {
      id: 'current',
      name: '当前调音参数',
      description: '从工作台导出的自定义音效参数',
      config,
      isBuiltin: false,
      updatedAt: 0,
    };
    setJsonDraft(exportPresetJson(target));
    setJsonModalMode('export');
  };

  const handleOpenImportJson = () => {
    setJsonDraft('');
    setJsonModalMode('import');
  };

  const handleConfirmImportJson = async () => {
    if (!jsonDraft.trim()) return;
    try {
      const saved = await importPresetJson(jsonDraft);
      setJsonModalMode(null);
      setJsonDraft('');
      showNotice('导入成功', `已导入预设「${saved.name}」`);
    } catch (err) {
      showNotice('导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleResetEq = () => {
    updateConfig({ eqBandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>ViPER 音效工作台</Text>
            <Text style={styles.subtitle}>
              内核: {backendName} · {currentRoute.deviceName} ({Math.round(currentRoute.sampleRate / 1000)}kHz)
            </Text>
          </View>
          <Switch
            value={config.enabled && !bypassed}
            onValueChange={(v) => {
              if (bypassed) toggleBypass();
              updateConfig({ enabled: v });
            }}
            trackColor={{ false: Palette.border, true: Palette.accent }}
            thumbColor={Palette.text}
          />
        </View>

        <View style={styles.abRow}>
          <Pressable
            onPress={toggleBypass}
            style={[styles.abBtn, bypassed && styles.abBtnBypassed]}>
            <Ionicons
              name={bypassed ? 'ear-outline' : 'sparkles'}
              size={16}
              color={bypassed ? Palette.warning : Palette.accent}
            />
            <Text style={[styles.abText, { color: bypassed ? Palette.warning : Palette.accent }]}>
              {bypassed ? '当前: 原声对比中 (点击恢复音效)' : 'A/B 对比: 点此切回原声'}
            </Text>
          </Pressable>

          <Pressable onPress={() => void handleBindRoute()} style={styles.bindBtn}>
            <Ionicons name="headset-outline" size={16} color={Palette.cyan} />
            <Text style={styles.bindText}>绑定设备</Text>
          </Pressable>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>调音预设</Text>
          <View style={styles.presetToolbar}>
            <Pressable onPress={handleOpenImportJson} style={styles.miniAction}>
              <Text style={styles.miniActionText}>导入</Text>
            </Pressable>
            <Pressable onPress={handleOpenExportJson} style={styles.miniAction}>
              <Text style={styles.miniActionText}>导出</Text>
            </Pressable>
            <Pressable onPress={() => setSaveModalOpen(true)} style={styles.miniAction}>
              <Text style={styles.miniActionText}>+ 存为预设</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
          {presets.map((p) => {
            const active = activePresetId === p.id;
            return (
              <Pressable
                key={p.id}
                onPress={() => void applyPreset(p)}
                style={[styles.presetCard, active && styles.presetCardActive]}>
                <View style={styles.presetCardTop}>
                  <Text numberOfLines={1} style={[styles.presetName, active && { color: Palette.accent }]}>
                    {p.name}
                  </Text>
                  {!p.isBuiltin && (
                    <Pressable
                      hitSlop={8}
                      onPress={(e) => {
                        e.stopPropagation();
                        handleDeletePreset(p.id, p.name);
                      }}>
                      <Ionicons name="trash-outline" size={14} color={Palette.danger} />
                    </Pressable>
                  )}
                </View>
                <Text numberOfLines={2} style={styles.presetDesc}>
                  {p.description}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {routeBindings.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>已绑定设备记忆 ({routeBindings.length})</Text>
            {routeBindings.map((rb) => {
              const presetLabel =
                presets.find((p) => p.id === rb.presetId)?.name ?? '已删除预设';
              return (
                <View key={rb.routeKey} style={styles.bindingRow}>
                  <Ionicons name="headset" size={16} color={Palette.cyan} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.bindingDevice}>{rb.displayName}</Text>
                    <Text style={styles.bindingPreset}>自动启用: {presetLabel}</Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() =>
                      confirmAction(
                        '解除绑定',
                        `确定取消「${rb.displayName}」的自动预设记忆吗？`,
                        () => unbindRoute(rb.routeKey),
                        '解除'
                      )
                    }>
                    <Ionicons name="close-circle-outline" size={18} color={Palette.textMuted} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        {/* 10-Band EQ */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>10 段参量均衡器 (FIR/IIR EQ)</Text>
              <Text style={styles.cardSub}>31Hz ~ 16kHz 实时浮点均衡</Text>
            </View>
            <Pressable onPress={handleResetEq} style={styles.resetEqBtn}>
              <Text style={styles.resetEqText}>归零</Text>
            </Pressable>
            <Switch
              value={config.eqEnabled}
              onValueChange={(v) => updateConfig({ eqEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>
          <EqCurveEditor
            bands={config.eqBandsDb}
            enabled={config.enabled && !bypassed && config.eqEnabled}
            onChangeBand={updateEqBand}
          />
        </View>

        {/* Convolver (.irs) */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>脉冲响应卷积器 (Convolver)</Text>
              <Text style={styles.cardSub}>支持导入第三方 .irs / .wav 脉冲样本模拟耳放与声场</Text>
            </View>
            <Switch
              value={config.convolverEnabled}
              onValueChange={(v) => updateConfig({ convolverEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>

          <View style={styles.irsActions}>
            <Pressable onPress={() => void handleImportIrs()} style={styles.irsImportBtn}>
              <Ionicons name="folder-open-outline" size={16} color={Palette.bg} />
              <Text style={styles.irsImportText}>导入 .irs / .wav 样本</Text>
            </Pressable>
            {activeIrsId && (
              <Pressable onPress={() => void selectIrsFile(null)} style={styles.irsClearBtn}>
                <Text style={styles.irsClearText}>卸载当前样本</Text>
              </Pressable>
            )}
          </View>

          {irsFiles.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modeRow}>
              {irsFiles.map((irs) => {
                const active = activeIrsId === irs.id;
                return (
                  <Pressable
                    key={irs.id}
                    onPress={() => void selectIrsFile(irs)}
                    style={[styles.modeChip, active && styles.modeChipActive]}>
                    <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                      {irs.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <HorizontalSlider
            label="卷积湿干比 (Wet/Dry Mix)"
            valueText={`${Math.round(config.convolverMix * 100)}%`}
            value={config.convolverMix}
            min={0}
            max={1}
            step={0.05}
            disabled={!config.convolverEnabled}
            onChange={(v) => updateConfig({ convolverMix: v })}
          />
          <HorizontalSlider
            label="声道交叉混合 (Cross-Channel)"
            valueText={`${Math.round(config.convolverCrossChannel * 100)}%`}
            value={config.convolverCrossChannel}
            min={0}
            max={1}
            step={0.05}
            disabled={!config.convolverEnabled}
            onChange={(v) => updateConfig({ convolverCrossChannel: v })}
          />
        </View>

        {/* ViPER Bass */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View>
              <Text style={styles.cardTitle}>ViPER Bass 低音增强</Text>
              <Text style={styles.cardSub}>提升低频下潜与弹性</Text>
            </View>
            <Switch
              value={config.bassEnabled}
              onValueChange={(v) => updateConfig({ bassEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>
          <View style={styles.modeRow}>
            {BASS_MODES.map((label, idx) => {
              const active = config.bassMode === idx;
              return (
                <Pressable
                  key={label}
                  onPress={() => updateConfig({ bassMode: idx as 0 | 1 | 2 })}
                  style={[styles.modeChip, active && styles.modeChipActive]}>
                  <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <HorizontalSlider
            label="低音截止频率"
            valueText={`${Math.round(config.bassFreqHz)} Hz`}
            value={config.bassFreqHz}
            min={35}
            max={150}
            step={1}
            disabled={!config.bassEnabled}
            onChange={(v) => updateConfig({ bassFreqHz: v })}
          />
          <HorizontalSlider
            label="低音增益"
            valueText={`+${config.bassGainDb.toFixed(1)} dB`}
            value={config.bassGainDb}
            min={0}
            max={12}
            step={0.5}
            disabled={!config.bassEnabled}
            onChange={(v) => updateConfig({ bassGainDb: v })}
          />
        </View>

        {/* ViPER Clarity */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View>
              <Text style={styles.cardTitle}>ViPER Clarity 高频清晰度</Text>
              <Text style={styles.cardSub}>消除闷糊感，增强齿音空气感与细节解析</Text>
            </View>
            <Switch
              value={config.clarityEnabled}
              onValueChange={(v) => updateConfig({ clarityEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>
          <View style={styles.modeRow}>
            {CLARITY_MODES.map((label, idx) => {
              const active = config.clarityMode === idx;
              return (
                <Pressable
                  key={label}
                  onPress={() => updateConfig({ clarityMode: idx as 0 | 1 | 2 })}
                  style={[styles.modeChip, active && styles.modeChipActive]}>
                  <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <HorizontalSlider
            label="清晰度强度"
            valueText={`+${config.clarityGainDb.toFixed(1)} dB`}
            value={config.clarityGainDb}
            min={0}
            max={10}
            step={0.5}
            disabled={!config.clarityEnabled}
            accentColor={Palette.cyan}
            onChange={(v) => updateConfig({ clarityGainDb: v })}
          />
        </View>

        {/* VHE Surround + Tube + Gain/Limiter */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View>
              <Text style={styles.cardTitle}>空间声场 (VHE) & 电子管模拟</Text>
              <Text style={styles.cardSub}>缓解耳机头中效应，增加模拟器材温润染色</Text>
            </View>
            <Switch
              value={config.surroundEnabled}
              onValueChange={(v) => updateConfig({ surroundEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>

          <HorizontalSlider
            label="VHE 声场等级"
            valueText={`Level ${config.surroundLevel}`}
            value={config.surroundLevel}
            min={1}
            max={5}
            step={1}
            disabled={!config.surroundEnabled}
            onChange={(v) => updateConfig({ surroundLevel: Math.round(v) })}
          />
          <HorizontalSlider
            label="立体声声场宽度"
            valueText={`${Math.round(config.stereoWidth * 100)}%`}
            value={config.stereoWidth}
            min={0.5}
            max={1.8}
            step={0.05}
            onChange={(v) => updateConfig({ stereoWidth: v })}
          />

          <View style={[styles.cardHeader, { marginTop: 8 }]}>
            <Text style={styles.cardSub}>电子管模拟器 (Tube Simulator)</Text>
            <Switch
              value={config.tubeEnabled}
              onValueChange={(v) => updateConfig({ tubeEnabled: v })}
              trackColor={{ false: Palette.border, true: Palette.accent }}
            />
          </View>
          <HorizontalSlider
            label="电子管暖度染色"
            valueText={`${Math.round(config.tubeDrive * 100)}%`}
            value={config.tubeDrive}
            min={0}
            max={1}
            step={0.05}
            disabled={!config.tubeEnabled}
            accentColor={Palette.warning}
            onChange={(v) => updateConfig({ tubeDrive: v })}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>前级 / 输出增益与安全限幅</Text>
          <HorizontalSlider
            label="前级增益 (Pre-Gain)"
            valueText={`${config.preGainDb >= 0 ? '+' : ''}${config.preGainDb.toFixed(1)} dB`}
            value={config.preGainDb}
            min={-12}
            max={6}
            step={0.5}
            onChange={(v) => updateConfig({ preGainDb: v })}
          />
          <HorizontalSlider
            label="主输出增益 (Output Gain)"
            valueText={`${config.outputGainDb >= 0 ? '+' : ''}${config.outputGainDb.toFixed(1)} dB`}
            value={config.outputGainDb}
            min={-12}
            max={6}
            step={0.5}
            onChange={(v) => updateConfig({ outputGainDb: v })}
          />
          <HorizontalSlider
            label="防爆音限幅阈值 (Limiter)"
            valueText={`${config.limiterThresholdDb.toFixed(1)} dBFS`}
            value={config.limiterThresholdDb}
            min={-6}
            max={-0.1}
            step={0.1}
            accentColor={Palette.danger}
            onChange={(v) => updateConfig({ limiterThresholdDb: v })}
          />
        </View>
      </ScrollView>

      <Modal visible={saveModalOpen} transparent animationType="fade" onRequestClose={() => setSaveModalOpen(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>保存当前调音为预设</Text>
            <TextInput
              value={presetName}
              onChangeText={setPresetName}
              placeholder="例如：我的 AirPods Pro 专属人声"
              placeholderTextColor={Palette.textMuted}
              style={styles.input}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setSaveModalOpen(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
              <Pressable onPress={() => void handleSavePreset()} style={styles.confirmBtn}>
                <Text style={styles.confirmText}>保存</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={jsonModalMode !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setJsonModalMode(null)}>
        <View style={styles.modalMask}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {jsonModalMode === 'export' ? '导出预设 JSON' : '导入预设 JSON'}
            </Text>
            <Text style={styles.cardSub}>
              {jsonModalMode === 'export'
                ? '全选复制下方 JSON 即可分享或备份'
                : '粘贴 ViPER Music 导出的预设 JSON 内容'}
            </Text>
            <TextInput
              value={jsonDraft}
              onChangeText={setJsonDraft}
              editable={jsonModalMode === 'import'}
              multiline
              textAlignVertical="top"
              autoCapitalize="none"
              autoCorrect={false}
              selectTextOnFocus={jsonModalMode === 'export'}
              placeholder={jsonModalMode === 'import' ? '{"name":"...", "config":{...}}' : ''}
              placeholderTextColor={Palette.textMuted}
              style={styles.jsonInput}
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setJsonModalMode(null)} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>
                  {jsonModalMode === 'export' ? '关闭' : '取消'}
                </Text>
              </Pressable>
              {jsonModalMode === 'import' && (
                <Pressable onPress={() => void handleConfirmImportJson()} style={styles.confirmBtn}>
                  <Text style={styles.confirmText}>导入保存</Text>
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
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: Palette.text, fontSize: 22, fontWeight: '800' },
  subtitle: { color: Palette.textSecondary, fontSize: 11, marginTop: 2 },
  abRow: { flexDirection: 'row', gap: 8 },
  abBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: Palette.accentDim,
    borderWidth: 1,
    borderColor: Palette.accent,
  },
  abBtnBypassed: {
    backgroundColor: 'rgba(255, 181, 71, 0.14)',
    borderColor: Palette.warning,
  },
  abText: { fontSize: 12, fontWeight: '700' },
  bindBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  bindText: { color: Palette.cyan, fontSize: 12, fontWeight: '700' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: Palette.text, fontSize: 15, fontWeight: '700' },
  presetToolbar: { flexDirection: 'row', gap: 6 },
  miniAction: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  miniActionText: { color: Palette.accent, fontSize: 12, fontWeight: '600' },
  presetRow: { gap: 10 },
  presetCard: {
    width: 164,
    padding: 12,
    borderRadius: 14,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
    gap: 4,
  },
  presetCardActive: {
    backgroundColor: Palette.accentDim,
    borderColor: Palette.accent,
  },
  presetCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  presetName: { flex: 1, color: Palette.text, fontSize: 14, fontWeight: '700' },
  presetDesc: { color: Palette.textSecondary, fontSize: 11, lineHeight: 15 },
  bindingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  bindingDevice: { color: Palette.text, fontSize: 13, fontWeight: '600' },
  bindingPreset: { color: Palette.textSecondary, fontSize: 11 },
  resetEqBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  resetEqText: { color: Palette.textSecondary, fontSize: 11, fontWeight: '600' },
  card: {
    backgroundColor: Palette.surface,
    borderRadius: 16,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  cardTitle: { color: Palette.text, fontSize: 15, fontWeight: '700' },
  cardSub: { color: Palette.textSecondary, fontSize: 11, marginTop: 2 },
  modeRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  modeChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  modeChipActive: { backgroundColor: Palette.accentDim, borderColor: Palette.accent },
  modeChipText: { color: Palette.textSecondary, fontSize: 12, fontWeight: '600' },
  modeChipTextActive: { color: Palette.accent },
  irsActions: { flexDirection: 'row', gap: 8 },
  irsImportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.accent,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  irsImportText: { color: Palette.bg, fontSize: 12, fontWeight: '700' },
  irsClearBtn: {
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  irsClearText: { color: Palette.textSecondary, fontSize: 12 },
  modalMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: Palette.surface,
    borderRadius: 16,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  modalTitle: { color: Palette.text, fontSize: 17, fontWeight: '700' },
  input: {
    backgroundColor: Palette.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Palette.text,
    fontSize: 14,
  },
  jsonInput: {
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
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 8 },
  cancelText: { color: Palette.textSecondary, fontSize: 14 },
  confirmBtn: {
    backgroundColor: Palette.accent,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  confirmText: { color: Palette.bg, fontWeight: '700', fontSize: 14 },
});
