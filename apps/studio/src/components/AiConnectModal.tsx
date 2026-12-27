import React, { useEffect, useState } from 'react';
import { Check, ClipboardCopy, RefreshCw, Terminal, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import type { IntegrationInfo } from '../types';

type GenericFormat = 'json' | 'servers' | 'opencode' | 'toml';

type AgentVariant = {
  id: string;
  label: string;
  config: string;
  skill: string;
  receipt: string;
  detected: boolean;
  managed: boolean;
  configured: boolean;
  matches: boolean;
  version: string | null;
  error: string | null;
};

type AgentState = {
  target: string;
  label: string;
  region: 'cn' | 'global';
  kind: 'CLI' | 'IDE' | '桌面';
  configHint: string;
  hint: string;
  variant?: string;
  config: string;
  skill: string;
  version: string | null;
  error: string | null;
  managed: boolean;
  configured: boolean;
  matches: boolean;
  detected: boolean;
  variants?: AgentVariant[];
};

type Diagnostics = {
  agents: Record<string, AgentState>;
  projectsDir: string;
  mcpExists: boolean;
  sharedSkillsAvailable: boolean;
};

type Probe = { ffmpeg: boolean; ffprobe: boolean; toolCount: number };

type SkillsPackStatus = {
  packsRoot: string;
  registryUrl: string | null;
  factoryVersion: string;
  officialVersion: string | null;
  counts: {
    totalActive: number;
    styles: number;
    modules: number;
    factory: number;
    officialOverrides: number;
    customUserStyles: number;
    quarantined: number;
  };
  availableRollbacks: string[];
};

type SkillsCheckResult = {
  registryUrl: string;
  currentVersion: string;
  remoteVersion: string;
  hasUpdate: boolean;
  changelog: string[];
  diff: { added: string[]; updated: string[]; unchangedCount: number };
};

const postSkills = async (action: 'check' | 'update' | 'rollback', body: object = {}) => {
  const res = await fetch(`/api/system/skills/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Vlogcut-Confirm': 'studio' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '操作失败');
  return data;
};

const GENERIC_FORMATS: Array<{ id: GenericFormat; label: string; hint: string }> = [
  { id: 'json', label: '标准 JSON', hint: 'mcpServers · Cherry Studio / 通义灵码 / Cline / Roo Code / Continue / ChatWise' },
  { id: 'servers', label: 'servers JSON', hint: 'servers (stdio) · VS Code / 兼容客户端' },
  { id: 'opencode', label: 'local JSON', hint: 'mcp (type: local) · OpenCode 及同类格式' },
  { id: 'toml', label: 'TOML', hint: 'mcp_servers · TOML 配置类 CLI Agent' },
];

const post = async (body: object) => {
  const res = await fetch('/api/system/setup-agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Vlogcut-Confirm': 'studio' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '请检查本地服务');
  return data;
};

function statusTag(a: AgentState): string {
  if (a.error) return '配置异常';
  if (a.managed) return '可恢复';
  if (a.configured) return a.matches ? '已接入' : '已有配置';
  if (a.detected) return '已检测到';
  return '未检测到';
}

function isHighlighted(a: AgentState): boolean {
  return a.detected || a.configured || a.managed || Boolean(a.error);
}

export const AiConnectModal: React.FC = () => {
  const { showAiModal, setModal, showToast } = useEditorStore();
  const [info, setInfo] = useState<IntegrationInfo>();
  const [diag, setDiag] = useState<Diagnostics>();
  const [probe, setProbe] = useState<Probe>();
  const [selected, setSelected] = useState<string>('generic');
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const [genericFmt, setGenericFmt] = useState<GenericFormat>('json');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, reload] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [skillsStatus, setSkillsStatus] = useState<SkillsPackStatus>();
  const [skillsCheck, setSkillsCheck] = useState<SkillsCheckResult | null>(null);
  const [skillsBusy, setSkillsBusy] = useState(false);
  const [skillsMsg, setSkillsMsg] = useState('');
  const [skillsUrl, setSkillsUrl] = useState('');
  const [skillsProxy, setSkillsProxy] = useState('');

  useEffect(() => {
    if (!showAiModal) return;
    let live = true;
    setInfo(undefined);
    setDiag(undefined);
    setProbe(undefined);
    setMessage('');
    setCopiedKey(null);
    setSkillsCheck(null);
    setSkillsMsg('');
    const load = async () => {
      try {
        const [i, d] = await Promise.all(
          ['/api/integration-info', '/api/system/agent-diagnostics'].map(async (url) => {
            const res = await fetch(url);
            if (!res.ok) throw Error('读取环境失败');
            return res.json();
          })
        );
        if (!live) return;
        setInfo(i);
        setDiag(d);
        fetch('/api/system/skills/status')
          .then((r) => (r.ok ? r.json() : null))
          .then((s) => {
            if (live && s) setSkillsStatus(s);
          })
          .catch(() => {});
        const list = Object.values((d as Diagnostics).agents ?? {});
        const firstActive = list.find(isHighlighted);
        setSelected((cur) => {
          if (cur !== 'generic' && (d as Diagnostics).agents[cur]) return cur;
          return firstActive?.target ?? 'generic';
        });
        const check = await post({ action: 'probe' });
        if (live) setProbe(check);
      } catch (e) {
        if (live) setMessage(e instanceof Error ? e.message : '检测失败');
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [showAiModal, refresh]);

  useEffect(() => {
    if (!showAiModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        setModal('ai', false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAiModal, busy, setModal]);

  if (!showAiModal) return null;

  const allAgents = diag ? Object.values(diag.agents) : [];
  const detectedAgents = allAgents.filter(isHighlighted);
  const otherCnAgents = allAgents.filter((a) => !isHighlighted(a) && a.region === 'cn');
  const otherGlobalAgents = allAgents.filter((a) => !isHighlighted(a) && a.region !== 'cn');
  const otherCount = otherCnAgents.length + otherGlobalAgents.length;

  const isGeneric = selected === 'generic';
  const agent = !isGeneric ? diag?.agents[selected] : undefined;
  const visibleVariants =
    agent?.variants && agent.variants.length > 1
      ? agent.variants.filter((v) => v.detected || v.managed || v.configured || Boolean(v.error))
      : [];
  const explicitVariant =
    selectedVariant && visibleVariants.some((v) => v.id === selectedVariant)
      ? visibleVariants.find((v) => v.id === selectedVariant) ?? null
      : null;
  const defaultVariant =
    agent?.variants && agent.variant
      ? agent.variants.find((v) => v.id === agent.variant) ?? null
      : null;
  const activeView = explicitVariant
    ? {
        label: explicitVariant.label,
        config: explicitVariant.config,
        skill: explicitVariant.skill,
        version: explicitVariant.version,
        error: explicitVariant.error,
        managed: explicitVariant.managed,
        configured: explicitVariant.configured,
        matches: explicitVariant.matches,
        detected: explicitVariant.detected,
        variantId: explicitVariant.id,
      }
    : agent
    ? {
        label: visibleVariants.length > 1 && defaultVariant ? defaultVariant.label : agent.label,
        config: agent.config,
        skill: agent.skill,
        version: agent.version,
        error: agent.error,
        managed: agent.managed,
        configured: agent.configured,
        matches: agent.matches,
        detected: agent.detected,
        variantId: undefined as string | undefined,
      }
    : undefined;

  const manualConfig = !info
    ? ''
    : isGeneric
    ? genericFmt === 'servers'
      ? info.genericVscodeMcpJson || ''
      : genericFmt === 'opencode'
      ? info.genericOpencodeMcpJson || ''
      : genericFmt === 'toml'
      ? info.genericToml || ''
      : info.genericMcpJson || ''
    : info.agentConfigs?.[selected] ?? '';

  const envLines = info?.genericEnv
    ? Object.entries(info.genericEnv)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')
    : info
    ? `VLOGCUT_STUDIO_URL=${info.studioUrl}\nVLOGCUT_PROJECTS_DIR=${info.projectsDir}\nVLOGCUT_AGENT_SOURCE=mcp-client`
    : '';

  const close = () => {
    if (!busy) setModal('ai', false);
  };

  const copyText = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      showToast('请手动选择复制', 'red');
    }
  };

  const change = async (action: 'install' | 'restore') => {
    if (isGeneric || !agent || !activeView?.version || busy) return;
    const question =
      action === 'install'
        ? '为此客户端添加 MCP 与剪辑 Skill？请先关闭该客户端。'
        : '恢复接入前的配置，移除本次新增且未更改的 Skill 文件？';
    if (!window.confirm(`${activeView.label} · ${question}\n${activeView.config}\n${activeView.skill}`)) return;
    setBusy(true);
    setMessage('');
    try {
      const payload: Record<string, unknown> = { action, target: agent.target, version: activeView.version };
      if (activeView.variantId) payload.variant = activeView.variantId;
      const next = await post(payload);
      setDiag((d) => d && { ...d, agents: { ...d.agents, [agent.target]: next } });
      setMessage(
        action === 'install'
          ? '配置已写入。请重启所选客户端，再请它列出 VlogCut 工程。'
          : '已恢复接入前的配置，请重启客户端。'
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const runSkillsAction = async (action: 'check' | 'update' | 'rollback') => {
    setSkillsBusy(true);
    setSkillsMsg('');
    try {
      if (action === 'check') {
        const res = (await postSkills('check', {
          ...(skillsUrl.trim() ? { registryUrl: skillsUrl.trim() } : {}),
          ...(skillsProxy.trim() ? { proxyUrl: skillsProxy.trim() } : {}),
        })) as SkillsCheckResult;
        setSkillsCheck(res);
        setSkillsMsg(
          res.hasUpdate
            ? `发现新风格包 ${res.remoteVersion}（新增 ${res.diff.added.length} / 更新 ${res.diff.updated.length}），确认后可校验应用。`
            : `已是最新风格库（${res.currentVersion}，未变 ${res.diff.unchangedCount} 项）。`
        );
      } else if (action === 'update') {
        const res = await postSkills('update', {
          ...(skillsUrl.trim() ? { registryUrl: skillsUrl.trim() } : {}),
          ...(skillsProxy.trim() ? { proxyUrl: skillsProxy.trim() } : {}),
        });
        if (res.status) setSkillsStatus(res.status);
        setSkillsCheck(null);
        const msg = `已通过 SHA-256 与防冲突闸门更新至 ${res.version}（${res.filesApplied} 份文件，保留 custom/）。`;
        setSkillsMsg(msg);
        showToast(msg);
      } else {
        const toFactory = !skillsStatus?.availableRollbacks.length;
        const res = await postSkills('rollback', { toFactory });
        if (res.status) setSkillsStatus(res.status);
        setSkillsCheck(null);
        const msg = res.rolledBack
          ? `已回滚风格库至 ${res.version}（用户自定义 custom/ 保留完好）。`
          : res.note || '当前已处于出厂内置风格库状态。';
        setSkillsMsg(msg);
        showToast(msg);
      }
    } catch (e) {
      setSkillsMsg(e instanceof Error ? e.message : '风格库操作失败');
    } finally {
      setSkillsBusy(false);
    }
  };

  const ready = Boolean(probe?.ffmpeg && probe.ffprobe && probe.toolCount > 0);
  const btn =
    'px-3 py-1.5 rounded-lg border border-[var(--border-control)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer';

  const renderCard = (a: AgentState) => {
    const active = selected === a.target;
    return (
      <button
        key={a.target}
        type="button"
        aria-pressed={active}
        disabled={busy}
        onClick={() => {
          setSelected(a.target);
          setSelectedVariant(null);
          setMessage('');
          setCopiedKey(null);
        }}
        className={`px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-40 ${
          active
            ? 'border-[var(--accent)] bg-[var(--soft-accent)]'
            : 'border-[var(--border-control)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-medium text-[12px] truncate">{a.label}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0">
            {a.kind}
          </span>
        </div>
        <span
          className={`block text-[10.5px] mt-0.5 ${
            a.error
              ? 'text-[var(--error)]'
              : a.matches || a.managed
              ? 'text-[var(--ready)]'
              : a.detected
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {statusTag(a)}
        </span>
      </button>
    );
  };

  return (
    <div className="vc-modal-backdrop fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onMouseDown={close}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="AI 接入"
        onMouseDown={(e) => e.stopPropagation()}
        className="vc-modal-surface w-full max-w-2xl max-h-[90vh] overflow-auto bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[13px] rounded-2xl shadow-2xl border border-[var(--border-control)] p-5 space-y-4"
      >
        <header className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">连接你的 AI 助手</h2>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              统一 MCP stdio 内核 + 单一 Skill 母版；自动置顶本机已检测到的客户端
            </p>
          </div>
          <button
            aria-label="关闭"
            disabled={busy}
            onClick={close}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-panel)] px-3 py-2 border border-[var(--border-subtle)]">
          <div aria-live="polite" className="text-[12px]">
            {probe
              ? `FFmpeg ${probe.ffmpeg ? '✓' : '不可用'} · FFprobe ${probe.ffprobe ? '✓' : '不可用'} · MCP ${probe.toolCount ? probe.toolCount + ' 个工具' : '未响应'}`
              : message
              ? '检测未完成'
              : '正在检测本地剪辑组件…'}
          </div>
          <button className={`${btn} text-[12px] shrink-0`} disabled={busy} onClick={() => reload((v) => v + 1)}>
            <RefreshCw size={12} className="inline mr-1" />
            重试
          </button>
        </div>

        {diag && info && (
          <>
            <p className="text-[12px] text-[var(--text-secondary)] break-all">
              {info.studioUrl} · {diag.projectsDir}
              <br />
              这是本地自检，不代表外部客户端已连接。
            </p>

            {/* 1. Primary: Detected clients on this machine */}
            <div className="space-y-2">
              <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                本机已检测到的客户端（{detectedAgents.length}）
              </div>
              {detectedAgents.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {detectedAgents.map(renderCard)}
                </div>
              ) : (
                <p className="text-[12px] text-[var(--text-secondary)] rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] px-3 py-2">
                  暂未检测到已安装的预设客户端目录，可直接使用下方「通用 / 其他 Agent」或展开「更多支持的主流客户端」。
                </p>
              )}

              {/* 2. Always visible universal MCP entry */}
              <button
                type="button"
                aria-pressed={isGeneric}
                disabled={busy}
                onClick={() => {
                  setSelected('generic');
                  setMessage('');
                  setCopiedKey(null);
                }}
                className={`w-full px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-40 flex items-center justify-between gap-3 ${
                  isGeneric
                    ? 'border-[var(--accent)] bg-[var(--soft-accent)]'
                    : 'border-[var(--border-control)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-[12.5px] flex items-center gap-1.5">
                    <Terminal size={13} />
                    <span>通用 / 其他 Agent（标准 MCP stdio）</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                    适配 Cherry Studio · 通义灵码 · Cline · Roo Code · Continue · ChatWise · LobeChat · 自定义客户端
                  </p>
                </div>
                <span className="text-[11px] text-[var(--text-secondary)] shrink-0">参数 / 模板 / Prompt</span>
              </button>

              {/* 3. Collapsed undetected mainstream clients */}
              {otherCount > 0 && (
                <details className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] px-3 py-2">
                  <summary className="cursor-pointer text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                    更多支持的主流客户端（未检测到目录 · {otherCount} 款）
                  </summary>
                  <div className="mt-2.5 space-y-2.5">
                    {otherCnAgents.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--text-muted)]">国内主流（{otherCnAgents.length}）</div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {otherCnAgents.map(renderCard)}
                        </div>
                      </div>
                    )}
                    {otherGlobalAgents.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--text-muted)]">国际主流（{otherGlobalAgents.length}）</div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {otherGlobalAgents.map(renderCard)}
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>

            {/* Detail panel: Selected preset agent */}
            {!isGeneric && agent && activeView && (
              <>
                <div className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] p-3 break-all space-y-1.5 text-[12px]">
                  {visibleVariants.length > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap pb-1.5 mb-1 border-b border-[var(--border-subtle)]">
                      <span className="text-[11px] text-[var(--text-secondary)] mr-0.5">检测到多个版本：</span>
                      {visibleVariants.map((v) => {
                        const isCur = (explicitVariant?.id ?? agent.variant) === v.id;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            aria-pressed={isCur}
                            disabled={busy}
                            onClick={() => {
                              setSelectedVariant(v.id);
                              setMessage('');
                            }}
                            className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer transition-colors ${
                              isCur
                                ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--text-primary)] font-medium'
                                : 'border-[var(--border-control)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                            }`}
                          >
                            {v.label} · {v.error ? '异常' : v.managed ? '可恢复' : v.configured ? (v.matches ? '已接入' : '已有配置') : '未接入'}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <p>
                    <span className="text-[var(--text-secondary)]">配置文件 · </span>
                    {activeView.config}
                  </p>
                  <p>
                    <span className="text-[var(--text-secondary)]">剪辑 Skill · </span>
                    {activeView.skill}
                  </p>
                  <p className="text-[var(--text-secondary)] pt-0.5">
                    {activeView.error ||
                      (activeView.configured
                        ? activeView.matches
                          ? '已指向当前工作台。重启客户端后请用 vlog_list_projects 验证。'
                          : '已有其他 VlogCut 配置，不会直接覆盖。'
                        : activeView.detected
                        ? agent.hint
                        : '未检测到对应配置目录。请先安装并打开一次该客户端，或复制下方手动配置。')}
                  </p>
                </div>

                <details key={agent.target} className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] px-3 py-2">
                  <summary className="cursor-pointer text-[12px] font-medium">查看或复制手动配置</summary>
                  <pre className="my-2 p-2.5 rounded-lg bg-[var(--bg-canvas)] text-[11.5px] whitespace-pre-wrap break-all overflow-x-auto">
                    {manualConfig}
                  </pre>
                  <button
                    disabled={!manualConfig}
                    className={`${btn} text-[12px]`}
                    onClick={() => void copyText('manual', manualConfig)}
                  >
                    {copiedKey === 'manual' ? <Check size={13} className="inline mr-1" /> : <ClipboardCopy size={13} className="inline mr-1" />}
                    {copiedKey === 'manual' ? '已复制' : '复制配置'}
                  </button>
                </details>
              </>
            )}

            {/* Detail panel: Generic / Universal MCP Integration */}
            {isGeneric && (
              <div className="space-y-3">
                <div className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] p-3 space-y-2 text-[12px]">
                  <div className="font-medium">1. 图形表单客户端分项参数（Transport: stdio）</div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 bg-[var(--bg-canvas)] rounded-lg px-2.5 py-1.5">
                      <div className="min-w-0 break-all">
                        <span className="text-[var(--text-muted)] mr-1.5">Command:</span>
                        <code className="text-[11.5px]">{info.command}</code>
                      </div>
                      <button
                        type="button"
                        className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                        onClick={() => void copyText('cmd', info.command)}
                      >
                        {copiedKey === 'cmd' ? '已复制' : '复制'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 bg-[var(--bg-canvas)] rounded-lg px-2.5 py-1.5">
                      <div className="min-w-0 break-all">
                        <span className="text-[var(--text-muted)] mr-1.5">Args:</span>
                        <code className="text-[11.5px]">{info.args.length ? info.args.join(' ') : '（无参数）'}</code>
                      </div>
                      {info.args.length > 0 && (
                        <button
                          type="button"
                          className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                          onClick={() => void copyText('args', info.args.join(' '))}
                        >
                          {copiedKey === 'args' ? '已复制' : '复制'}
                        </button>
                      )}
                    </div>

                    <div className="bg-[var(--bg-canvas)] rounded-lg px-2.5 py-1.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)]">Env 环境变量:</span>
                        <button
                          type="button"
                          className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                          onClick={() => void copyText('env', envLines)}
                        >
                          {copiedKey === 'env' ? '已复制' : '复制全部'}
                        </button>
                      </div>
                      <pre className="text-[11px] whitespace-pre-wrap break-all text-[var(--text-secondary)]">{envLines}</pre>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] p-3 space-y-2 text-[12px]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-medium">2. 多格式配置文件模板</span>
                    <div className="flex items-center gap-1 flex-wrap">
                      {GENERIC_FORMATS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={genericFmt === f.id}
                          onClick={() => setGenericFmt(f.id)}
                          className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer transition-colors ${
                            genericFmt === f.id
                              ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--text-primary)] font-medium'
                              : 'border-[var(--border-control)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {GENERIC_FORMATS.find((f) => f.id === genericFmt)?.hint}
                  </p>
                  <pre className="p-2.5 rounded-lg bg-[var(--bg-canvas)] text-[11.5px] whitespace-pre-wrap break-all overflow-x-auto">
                    {manualConfig}
                  </pre>
                  <button
                    disabled={!manualConfig}
                    className={`${btn} text-[12px]`}
                    onClick={() => void copyText('generic-cfg', manualConfig)}
                  >
                    {copiedKey === 'generic-cfg' ? <Check size={13} className="inline mr-1" /> : <ClipboardCopy size={13} className="inline mr-1" />}
                    {copiedKey === 'generic-cfg' ? '已复制配置' : '复制当前模板'}
                  </button>
                </div>

                <div className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] p-3 space-y-2 text-[12px]">
                  <div className="font-medium">3. 通用剪辑指令 &amp; CLI 自定义写入</div>
                  <p className="text-[11.5px] text-[var(--text-secondary)]">
                    可复制单一母版剪辑指令到任意客户端的 System Prompt / Custom Instructions / Rules；
                    支持自定义 JSON 配置路径的客户端也可通过本机 CLI 安全备份并写入：
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!info.genericSkillPrompt}
                      className={`${btn} text-[12px]`}
                      onClick={() => void copyText('prompt', info.genericSkillPrompt || '')}
                    >
                      {copiedKey === 'prompt' ? <Check size={13} className="inline mr-1" /> : <ClipboardCopy size={13} className="inline mr-1" />}
                      {copiedKey === 'prompt' ? '已复制剪辑指令' : '复制通用剪辑指令 (Prompt)'}
                    </button>
                    {info.genericCliCommand && (
                      <button
                        type="button"
                        className={`${btn} text-[12px]`}
                        onClick={() => void copyText('cli', info.genericCliCommand || '')}
                      >
                        {copiedKey === 'cli' ? <Check size={13} className="inline mr-1" /> : <ClipboardCopy size={13} className="inline mr-1" />}
                        {copiedKey === 'cli' ? '已复制 CLI 命令' : '复制 CLI 通用接入命令'}
                      </button>
                    )}
                  </div>
                  {info.genericCliCommand && (
                    <pre className="p-2 rounded-lg bg-[var(--bg-canvas)] text-[11px] whitespace-pre-wrap break-words overflow-x-auto text-[var(--text-secondary)]">
                      {info.genericCliCommand}
                    </pre>
                  )}
                  {info.sharedSkillsSrc && (
                    <p className="text-[11px] text-[var(--text-muted)] break-all">
                      共享协议与 Skill 母版：{info.sharedSkillsSrc}
                    </p>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {message && (
          <p role="status" className="break-words text-[12px] text-[var(--text-primary)]">
            {message}
          </p>
        )}

        {/* Offline-first local 3-tier editorial style & skill pack manager */}
        {skillsStatus && (
          <details className="rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] px-3 py-2 text-[12px]">
            <summary className="cursor-pointer font-medium flex items-center justify-between gap-2">
              <span>本地风格知识库与安全更新（默认离线）</span>
              <span className="text-[11px] font-normal text-[var(--text-secondary)]">
                {skillsStatus.counts.totalActive} 份（{skillsStatus.counts.styles} 风格 + {skillsStatus.counts.modules} 模块）·{' '}
                {skillsStatus.officialVersion || skillsStatus.factoryVersion}
              </span>
            </summary>
            <div className="mt-2.5 space-y-2 text-[11.5px] text-[var(--text-secondary)]">
              <p>
                三层隔离（用户 <code>custom/</code> &gt; 官方 <code>official/</code> &gt; 出厂内置）；
                仅在你手动点击时才连接清单源，经 SHA-256 与防冲突闸门校验后原子生效。
                {skillsStatus.counts.customUserStyles > 0 && ` 当前自定义风格 ${skillsStatus.counts.customUserStyles} 份。`}
                {skillsStatus.counts.quarantined > 0 && ` ⚠️ 已隔离异常文件 ${skillsStatus.counts.quarantined} 份。`}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  value={skillsUrl}
                  onChange={(e) => setSkillsUrl(e.target.value)}
                  disabled={skillsBusy}
                  placeholder="清单 URL（留空使用默认官方 GitHub 源）"
                  className="bg-[var(--bg-canvas)] border border-[var(--border-control)] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  value={skillsProxy}
                  onChange={(e) => setSkillsProxy(e.target.value)}
                  disabled={skillsBusy}
                  placeholder="可选代理，如 http://127.0.0.1:7890"
                  className="bg-[var(--bg-canvas)] border border-[var(--border-control)] rounded-lg px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              {skillsCheck && skillsCheck.hasUpdate && (
                <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2 space-y-1 text-[11px]">
                  <div className="font-medium text-[var(--text-primary)]">
                    可更新：{skillsCheck.currentVersion} → {skillsCheck.remoteVersion}（新增 {skillsCheck.diff.added.length} · 更新{' '}
                    {skillsCheck.diff.updated.length}）
                  </div>
                  {skillsCheck.changelog.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5">
                      {skillsCheck.changelog.slice(0, 4).map((line, idx) => (
                        <li key={idx}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={skillsBusy}
                  className={`${btn} text-[11.5px] py-1 px-2.5`}
                  onClick={() => void runSkillsAction('check')}
                >
                  {skillsBusy ? '处理中…' : '检查 GitHub 更新'}
                </button>
                {skillsCheck?.hasUpdate && (
                  <button
                    type="button"
                    disabled={skillsBusy}
                    className="px-2.5 py-1 rounded-lg bg-[var(--accent)] text-white text-[11.5px] font-medium disabled:opacity-40 cursor-pointer"
                    onClick={() => void runSkillsAction('update')}
                  >
                    校验并应用更新
                  </button>
                )}
                {(skillsStatus.officialVersion || skillsStatus.availableRollbacks.length > 0) && (
                  <button
                    type="button"
                    disabled={skillsBusy}
                    className={`${btn} text-[11.5px] py-1 px-2.5`}
                    onClick={() => void runSkillsAction('rollback')}
                  >
                    回滚版本
                  </button>
                )}
              </div>
              {skillsMsg && (
                <p role="status" className="text-[11.5px] text-[var(--text-primary)] break-words">
                  {skillsMsg}
                </p>
              )}
            </div>
          </details>
        )}

        <footer className="flex justify-end gap-2 pt-1">
          <button className={btn} disabled={busy} onClick={close}>
            直接剪辑
          </button>
          {!isGeneric &&
            agent &&
            activeView &&
            (activeView.managed ? (
              <button className={btn} disabled={busy || !activeView.version} onClick={() => void change('restore')}>
                恢复 {visibleVariants.length > 1 ? activeView.label : '原配置'}
              </button>
            ) : (
              <button
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-white font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                disabled={
                  busy || !ready || !activeView.version || !activeView.detected || activeView.configured || !diag?.sharedSkillsAvailable
                }
                onClick={() => void change('install')}
              >
                接入 {activeView.label}
              </button>
            ))}
        </footer>
      </section>
    </div>
  );
};
