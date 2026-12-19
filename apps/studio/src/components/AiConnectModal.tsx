import React, { useEffect, useState } from 'react';
import { Bot, Check, ClipboardCopy, Terminal, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import type { IntegrationInfo } from '../types';

export const AiConnectModal: React.FC = () => {
  const { showAiModal, setModal, showToast } = useEditorStore();
  const [info, setInfo] = useState<IntegrationInfo | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const applyAll = async () => {
    setApplying(true);
    try {
      const res = await fetch('/api/system/setup-agents', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '配置失败');
      showToast('已自动写入 Antigravity 与 Codex MCP 配置');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '自动配置失败', 'red');
    } finally {
      setApplying(false);
    }
  };

  useEffect(() => {
    if (!showAiModal) return;
    void fetch('/api/integration-info')
      .then((r) => r.json())
      .then((d) => setInfo(d as IntegrationInfo));
  }, [showAiModal]);

  if (!showAiModal) return null;

  const copy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    showToast('已复制到剪贴板');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[var(--bg-elevated)]/95 backdrop-blur-2xl border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
            <Bot className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>接入 Antigravity 与 Codex</span>
          </div>
          <button
            onClick={() => setModal('ai', false)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-[12px]">
          <p className="text-[var(--text-secondary)] leading-relaxed">
            通过标准 MCP 协议连接本地桥接地址 <code className="text-[var(--text-primary)]">{info?.studioUrl}</code>。AI 执行去气口、镜头卡、字幕或调色时，时间轴将实时同步刷新。
          </p>

          {info && (
            <>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    一键自动配置
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => void applyAll()}
                      disabled={applying}
                      className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent)] disabled:opacity-50 text-white text-[11px] font-medium cursor-pointer"
                    >
                      {applying ? '写入中...' : '立即一键写入本机'}
                    </button>
                    <button
                      onClick={() => void copy('cmd', info.setupCommand)}
                      className="flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      {copiedKey === 'cmd' ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                      <span>复制命令</span>
                    </button>
                  </div>
                </div>
                <pre className="bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl p-3 text-[11px] text-[var(--text-primary)] whitespace-pre-wrap break-all leading-relaxed">
                  {info.setupCommand}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-medium text-[var(--text-primary)]">Antigravity MCP 配置 (~/.gemini/config/mcp_config.json)</span>
                  <button
                    onClick={() => void copy('agy', info.antigravityMcpJson)}
                    className="flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {copiedKey === 'agy' ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                    <span>复制 JSON</span>
                  </button>
                </div>
                <pre className="bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl p-3 text-[11px] text-[var(--text-primary)] whitespace-pre-wrap break-all leading-relaxed">
                  {info.antigravityMcpJson}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-medium text-[var(--text-primary)]">Codex MCP 配置 (~/.codex/config.toml)</span>
                  <button
                    onClick={() => void copy('codex', info.codexToml)}
                    className="flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {copiedKey === 'codex' ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                    <span>复制 TOML</span>
                  </button>
                </div>
                <pre className="bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl p-3 text-[11px] text-[var(--text-primary)] whitespace-pre-wrap break-all leading-relaxed">
                  {info.codexToml}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
