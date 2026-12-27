import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';

const SHORTCUT_GROUPS = [
  {
    title: '剪辑与修剪（剪映标准逻辑）',
    items: [
      { keys: 'Ctrl + B / B', desc: '分割片段（未选中片段时自动切割播放头下片段）' },
      { keys: 'Q', desc: '向左裁剪：裁掉片段开头至播放头（主轨磁吸时自动波纹前移）' },
      { keys: 'W', desc: '向右裁剪：裁掉播放头至片段结尾（主轨磁吸时自动波纹前移）' },
      { keys: 'Delete / Backspace', desc: '删除片段（主轨磁吸开启时自动波纹闭合无黑场，支持多选批量删除）' },
      { keys: 'Shift + Delete', desc: '强制波纹删除并前移后续片段' },
      { keys: '长按空白区拖动 / Alt+拖动 / Shift+点选', desc: '剪映框选多个片段（可整体同步拖动、批量复制、批量改调色/删除）' },
      { keys: 'Ctrl + A', desc: '全选未锁定可见轨道的全部片段' },
      { keys: 'Ctrl + C / Ctrl + V', desc: '复制选中片段 / 在当前播放头位置粘贴' },
      { keys: 'Ctrl + Shift + C / V', desc: '复制调色属性 / 粘贴调色属性' },
      { keys: 'Ctrl + D', desc: '快速在片段后方创建副本' },
      { keys: 'Ctrl + Z / Ctrl + Shift + Z / Ctrl + Y', desc: '撤销 / 重做' },
    ],
  },
  {
    title: '轨道模式与工具',
    items: [
      { keys: 'P', desc: '开关「主轨磁吸」（主视频轨自动紧凑吸附无空隙）' },
      { keys: 'N', desc: '开关「自动吸附」（拖拽对齐切点、标记与播放头）' },
      { keys: 'S', desc: '开关「预览轴」（鼠标悬停时间轴即时指示时间位置）' },
      { keys: 'A / V', desc: '切换为选择模式' },
      { keys: 'C', desc: '切换为剃刀分割模式（点击任意位置即切开）' },
      { keys: 'M', desc: '在播放头处打标记点' },
      { keys: 'I / O / Alt + X', desc: '打导出入点 / 打导出出点 / 清除入出点区间' },
    ],
  },
  {
    title: '播放穿梭与视图缩放',
    items: [
      { keys: 'Space / K', desc: '播放 / 暂停' },
      { keys: 'J / L', desc: '后退步进 / 加速穿梭预览 (1x → 1.5x → 2x)' },
      { keys: '← / →', desc: '逐帧微调（上一帧 / 下一帧）' },
      { keys: 'Shift + ← / →', desc: '前后快跳 1 秒' },
      { keys: '↑ / ↓ / Home / End', desc: '上/下一个切点 / 跳至片头或片尾' },
      { keys: 'Ctrl + 滚轮 / Ctrl + ±', desc: '以鼠标 / 播放头为中心缩放时间轴' },
      { keys: '滚轮 / Shift + 滚轮', desc: '时间轴水平顺滑滚动' },
      { keys: '双击字幕 / 右键片段', desc: '画布直接改字 / 呼出剪映快捷上下文菜单' },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const { showShortcutsModal, setModal } = useEditorStore();
  React.useEffect(() => {
    if (!showShortcutsModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setModal('shortcuts', false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showShortcutsModal, setModal]);
  if (!showShortcutsModal) return null;

  return (
    <div
      onMouseDown={() => setModal('shortcuts', false)}
      className="vc-modal-backdrop fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="剪映交互逻辑与快捷键指南"
        onMouseDown={(e) => e.stopPropagation()}
        className="vc-modal-surface w-full max-w-2xl bg-[var(--bg-elevated)]/95 backdrop-blur-2xl border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden text-[12px]"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
            <Keyboard className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>剪映交互逻辑与快捷键指南</span>
          </div>
          <button
            aria-label="关闭快捷键指南"
            onClick={() => setModal('shortcuts', false)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">{group.title}</div>
              <div className="bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl divide-y divide-white/[0.06]">
                {group.items.map((item) => (
                  <div key={item.keys} className="px-3.5 py-2 flex items-center justify-between gap-4">
                    <span className="text-[var(--text-primary)]">{item.desc}</span>
                    <kbd className="px-2 py-0.5 rounded-md bg-[var(--bg-hover)] border border-white/[0.1] text-[11px] font-mono text-[var(--text-primary)] shrink-0">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
