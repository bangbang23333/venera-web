import { Sheet } from '../../components/Overlay';
import type { ReaderOverrides } from '../../lib/stores';
import { MODE_LABELS, READER_MODES, type ResolvedReaderPrefs } from './useReaderState';

export interface ReaderSettingsSheetProps {
  open: boolean;
  prefs: ResolvedReaderPrefs;
  onClose: () => void;
  onChange: <K extends keyof ReaderOverrides>(key: K, value: ReaderOverrides[K]) => void;
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="setting-row">
      <span className="setting-text">
        <span className="setting-label">{label}</span>
        {hint ? <span className="setting-hint">{hint}</span> : null}
      </span>
      <span className="switch">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="switch-track" />
      </span>
    </label>
  );
}

/** 阅读设置面板（写回 PATCH /api/settings 的 reader 段 + 本地覆盖）。 */
export function ReaderSettingsSheet({ open, prefs, onClose, onChange }: ReaderSettingsSheetProps) {
  return (
    <Sheet open={open} title="阅读设置" onClose={onClose} height="full">
      <div className="setting-group">
        <div className="setting-group-title">阅读模式</div>
        <div className="mode-grid">
          {READER_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className={`mode-option${prefs.mode === mode ? ' is-active' : ''}`}
              onClick={() => onChange('mode', mode)}
            >
              {MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">宽图拆分</div>
        <div className="segmented">
          {([
            { value: 'off', label: '关闭' },
            { value: 'auto', label: '自动' },
            { value: 'always', label: '总是' },
          ] as const).map((option) => (
            <button
              key={option.value}
              type="button"
              className={`segmented-item${prefs.splitWideImages === option.value ? ' is-active' : ''}`}
              onClick={() => onChange('splitWideImages', option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <label className="setting-row">
          <span className="setting-text">
            <span className="setting-label">拆分阈值（宽/高）</span>
            <span className="setting-hint">大于该比例视为宽图</span>
          </span>
          <input
            className="input input-number"
            type="number"
            min={0.8}
            max={3}
            step={0.1}
            value={prefs.splitThreshold}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value)) onChange('splitThreshold', Math.min(3, Math.max(0.8, value)));
            }}
          />
        </label>
      </div>

      <div className="setting-group">
        <div className="setting-group-title">显示</div>
        <SwitchRow label="夜间模式" hint="仅压暗界面与背景，不反色图片" checked={prefs.nightMode} onChange={(v) => onChange('nightMode', v)} />
        <SwitchRow label="显示页码" checked={prefs.showPageNumber} onChange={(v) => onChange('showPageNumber', v)} />
        <SwitchRow label="翻页动画" checked={prefs.pageAnimation} onChange={(v) => onChange('pageAnimation', v)} />
      </div>

      <div className="setting-group">
        <div className="setting-group-title">阅读行为</div>
        <SwitchRow label="点击翻页" hint="左右区域翻页，中间区域呼出控制栏" checked={prefs.tapToTurnPages} onChange={(v) => onChange('tapToTurnPages', v)} />
        <SwitchRow label="反转点击区域" checked={prefs.reverseTapZones} onChange={(v) => onChange('reverseTapZones', v)} />
        <SwitchRow
          label="跨章连读"
          hint="连续模式滚动到章末自动接下一章"
          checked={prefs.continuousAcrossChapters}
          onChange={(v) => onChange('continuousAcrossChapters', v)}
        />
        <SwitchRow label="自动进入下一章" checked={prefs.autoNextChapter} onChange={(v) => onChange('autoNextChapter', v)} />
        <SwitchRow label="保持屏幕常亮" checked={prefs.keepScreenAwake} onChange={(v) => onChange('keepScreenAwake', v)} />
        <label className="setting-row">
          <span className="setting-text">
            <span className="setting-label">预加载页数</span>
            <span className="setting-hint">当前页之后预取的数量</span>
          </span>
          <input
            className="input input-number"
            type="number"
            min={0}
            max={10}
            step={1}
            value={prefs.preloadCount}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value)) onChange('preloadCount', Math.min(10, Math.max(0, Math.round(value))));
            }}
          />
        </label>
      </div>
    </Sheet>
  );
}
