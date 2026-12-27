import { getProjectDuration } from '../types';
import { exportGaps } from '../export-gaps';
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, FileCode, Loader2, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import { ExpandingTagGroup, SpringStepper } from './InteractionPrimitives';

const EXPORT_STEPS = [
  { id: 'prep', label: '准备工程' },
  { id: 'fx', label: '合成特效' },
  { id: 'encode', label: '显卡编码' },
  { id: 'ready', label: '成片就绪' },
];

export const ExportModal: React.FC = () => {
  const { showExportModal, setModal, project, activeProjectId, gpuInfo, renderJob, startRender, showToast } =
    useEditorStore();
  const [resolution, setResolution] = useState<'native' | '1080p' | '720p' | '4k'>('native');
  const [fps, setFps] = useState<number>(project?.fps ?? 30);
  const [crf, setCrf] = useState<number>(20);
  const [encoder, setEncoder] = useState<'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'h264_qsv' | 'h264_amf' | 'h264_videotoolbox' | 'libx264'>('auto');
  const [loudnessTarget, setLoudnessTarget] = useState<'none' | 'youtube-14' | 'podcast-16' | 'broadcast-23'>('youtube-14');
  const [useInOutRange, setUseInOutRange] = useState<boolean>(false);
  const [jyResult, setJyResult] = useState<string | null>(null);

  useEffect(() => {
    if (project?.fps) setFps(project.fps);
    setUseInOutRange(false);
    setJyResult(null);
  }, [project?.id, project?.fps]);

  useEffect(() => {
    if (!showExportModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setModal('export', false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showExportModal, setModal]);

  if (!showExportModal || !project) return null;

  const dimensions = () => {
    let width = project.width;
    let height = project.height;
    if (resolution === '4k') {
      width = project.width >= project.height ? 3840 : 2160;
      height = project.width >= project.height ? 2160 : 3840;
    } else if (resolution === '1080p') {
      width = project.width >= project.height ? 1920 : 1080;
      height = project.width >= project.height ? 1080 : 1920;
    } else if (resolution === '720p') {
      width = project.width >= project.height ? 1280 : 720;
      height = project.width >= project.height ? 720 : 1280;
    }
    return { width, height };
  };
  const { width, height } = dimensions();
  const total = Math.max(0.1, getProjectDuration(project));
  const range = useInOutRange && project.inOutRange;
  const seconds = range ? Math.max(0.2, Math.min(total, range.outPoint) - Math.max(0, range.inPoint)) : total;
  // CQ / CRF 不固定码率，按像素吞吐和质量档位给出经验区间。
  const mbps = 8 * (width * height / 2073600) ** 0.85 * (fps / 30) ** 0.7 *
    2 ** ((20 - crf) / 6) * (encoder === 'hevc_nvenc' ? 0.7 : 1);
  const size = (factor: number) => ((mbps * factor + 0.192) * seconds / 8).toFixed(1);
  const handleExportMp4 = () => {
    const gaps = exportGaps(project.tracks, total, range || undefined, fps);
    if (gaps.length) {
      const times = gaps.slice(0, 4).map(([a,b]) => a.toFixed(2) + '–' + b.toFixed(2) + ' 秒').join('、');
      const more = gaps.length > 4 ? '等共 ' + gaps.length + ' 处' : '';
      if (!window.confirm('导出范围内 ' + times + more + ' 没有有效画面，可能出现黑场。确认保留并导出？取消可返回调整。')) return;
    }
    void startRender({ width, height, fps, crf, encoder, loudnessTarget, useInOutRange });
  };

  const handleExportJianying = async () => {
    if (!activeProjectId) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(activeProjectId)}/export/jianying`, {
        method: 'POST',
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 160) }; }
      if (!res.ok) {
        showToast(String(data.error || '导出剪映草稿失败'), 'red');
        return;
      }
      setJyResult(String(data.draftDir ?? ''));
      showToast('已生成剪映兼容草稿 JSON');
    } catch (err) {
      showToast(`导出剪映草稿失败: ${String(err)}`, 'red');
    }
  };

  return (
    <div
      className="vc-modal-backdrop fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4"
      onMouseDown={() => setModal('export', false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="导出成片"
        onMouseDown={(e) => e.stopPropagation()}
        className="vc-modal-surface w-full max-w-md bg-[var(--bg-elevated)]/95 backdrop-blur-2xl border border-white/[0.12] rounded-2xl shadow-2xl max-h-[92vh] overflow-y-auto text-[12px]"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
            <Download className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>导出成片</span>
          </div>
          <button
            aria-label="关闭导出"
            onClick={() => setModal('export', false)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          {gpuInfo && (
            <div className="px-3 py-2 rounded-xl bg-[var(--bg-panel)] border border-white/[0.08] text-[11px] text-[var(--text-primary)] flex items-center justify-between">
              <span className="flex items-center gap-2">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    gpuInfo.recommendedEncoder === 'h264_nvenc' ? 'ready-dot' : 'warn-dot'
                  }`}
                />
                <span>
                  {gpuInfo.detectedGpu ?? 'CPU'}
                  {gpuInfo.vramMb ? ` · ${gpuInfo.vramMb} MB` : ''}
                </span>
              </span>
              <span className="text-[var(--text-secondary)]">默认 {gpuInfo.recommendedEncoder}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] text-[var(--text-secondary)]">导出分辨率</label>
            <ExpandingTagGroup
              size="sm"
              options={[
                { id: 'native', label: `原尺寸 (${project.width}×${project.height})` },
                { id: '4k', label: '4K' },
                { id: '1080p', label: '1080p' },
                { id: '720p', label: '720p' },
              ]}
              value={resolution}
              onChange={(val) => setResolution(val as 'native' | '1080p' | '720p' | '4k')}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-[var(--text-secondary)]">视频编码器</label>
            <select
              value={encoder}
              onChange={(e) => setEncoder(e.target.value as typeof encoder)}
              className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="auto">
                自动优先显卡硬编 ({gpuInfo?.recommendedEncoder ?? 'h264_nvenc'})
              </option>
              {Object.entries({h264_nvenc:'NVIDIA NVENC H.264',hevc_nvenc:'NVIDIA NVENC HEVC',h264_qsv:'Intel QSV H.264',h264_amf:'AMD AMF H.264',h264_videotoolbox:'Apple VideoToolbox H.264'})
                .filter(([id]) => gpuInfo?.availableEncoders.includes(id)).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
              <option value="libx264">CPU 软件编码 (libx264)</option>
            </select>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1.5">帧率</label>
              <ExpandingTagGroup
                size="sm"
                options={[
                  { id: '24', label: '24 fps' },
                  { id: '30', label: '30 fps' },
                  { id: '60', label: '60 fps' },
                ]}
                value={String(fps)}
                onChange={(val) => setFps(Number(val))}
              />
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-secondary)] mb-1">画质 (CRF)</label>
              <select
                value={crf}
                onChange={(e) => setCrf(Number(e.target.value))}
                className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-3 py-2 text-[var(--text-primary)]"
              >
                <option value={17}>高画质 (17)</option>
                <option value={20}>均衡 (20)</option>
                <option value={24}>轻量 (24)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-[var(--text-secondary)]">响度标准化 (LUFS)</label>
            <select
              value={loudnessTarget}
              onChange={(e) => setLoudnessTarget(e.target.value as typeof loudnessTarget)}
              className="w-full bg-[var(--bg-panel)] border border-white/[0.1] rounded-lg px-3 py-2 text-[var(--text-primary)]"
            >
              <option value="youtube-14">-14 LUFS (B站 / YouTube / 抖音)</option>
              <option value="podcast-16">-16 LUFS (播客 / 口播)</option>
              <option value="broadcast-23">-23 LUFS (广电)</option>
              <option value="none">保持原混音电平</option>
            </select>
          </div>

          {project.inOutRange && (
            <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
              <input
                type="checkbox"
                checked={useInOutRange}
                onChange={(e) => setUseInOutRange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>
                仅导出入/出点区间 ({project.inOutRange.inPoint.toFixed(2)}s – {project.inOutRange.outPoint.toFixed(2)}s)
              </span>
            </label>
          )}

          <div className="text-[11px] text-[var(--text-secondary)] tabular-nums" title="按分辨率、帧率、质量和编码格式估算，实际体积随画面复杂度变化">
            {seconds.toFixed(2)} 秒 · 预计 {size(0.55)}–{size(1.65)} MB（可变码率，仅供参考）
          </div>
          {renderJob && (
            <div className="p-3 rounded-xl bg-[var(--bg-panel)] border border-white/[0.08] space-y-2.5">
              {(() => {
                const isDone = renderJob.status === 'completed';
                const isFailed = renderJob.status === 'failed';
                const stageIdx = isDone
                  ? 3
                  : renderJob.progress < 15
                  ? 0
                  : renderJob.progress < 45
                  ? 1
                  : 2;
                return (
                  <SpringStepper
                    steps={EXPORT_STEPS}
                    activeIndex={stageIdx}
                    completedCount={isDone ? 4 : stageIdx}
                    failed={isFailed}
                  />
                );
              })()}
              <div className="flex items-center justify-between gap-2">
                <span className={`font-medium flex items-center gap-1.5 min-w-0 ${renderJob.status === 'failed' ? 'text-[var(--error)]' : 'text-[var(--text-primary)]'}`}>
                  {renderJob.status === 'running' && <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[var(--accent)]" />}
                  {renderJob.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--ready)]" />}
                  <span className="break-words">{renderJob.message}</span>
                </span>
                <span className="tabular-nums text-[var(--text-secondary)] shrink-0">{renderJob.progress}%</span>
              </div>
              <div className="h-1.5 bg-[var(--bg-hover)] rounded-full overflow-hidden">
                <div
                  style={{ width: `${renderJob.progress}%`, transition: 'width 260ms var(--vc-spring)' }}
                  className={`h-full ${renderJob.status === 'failed' ? 'bg-[var(--error)]' : 'bg-[var(--accent)]'}`}
                />
              </div>
              {renderJob.outputPath && (
                <div className="text-[11px] text-[var(--text-secondary)] break-all space-y-1.5">
                  <div>输出：{renderJob.outputPath}</div>
                  {renderJob.encoderUsed && (
                    <div>
                      编码器：{renderJob.encoderUsed}
                      {renderJob.elapsedMs ? ` · 耗时 ${(renderJob.elapsedMs / 1000).toFixed(2)}s` : ''}
                    </div>
                  )}
                  {renderJob.status === 'completed' && renderJob.downloadUrl && (
                    <div className="flex items-center gap-2 pt-1 break-normal">
                      <a
                        href={renderJob.downloadUrl}
                        download
                        className="px-2.5 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent)] text-white font-medium inline-flex items-center gap-1 transition-colors duration-150"
                      >
                        <Download className="w-3 h-3" />
                        <span>下载 MP4</span>
                      </a>
                      <a
                        href={renderJob.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded-md bg-[var(--bg-hover)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] inline-flex items-center gap-1 transition-colors duration-150"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>新标签页预览</span>
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <button className="otio-action" onClick={async()=>{if(!activeProjectId)return;try{if(!await useEditorStore.getState().flushEdits())return;const {intelligence}=await import('./Intelligence');const {file}=await intelligence(activeProjectId,'export.otio');const a=document.createElement('a');a.href=`/api/projects/${encodeURIComponent(activeProjectId)}/files/${String(file).replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/')}`;a.download=project.name+'.otio';document.body.appendChild(a);a.click();a.remove();showToast(String(file))}catch(e){showToast(String(e),'red')}}}>导出 .otio 工程（DaVinci Resolve / Kdenlive）</button>
          {jyResult && (
            <div className="p-2.5 rounded-xl bg-[var(--bg-panel)] border border-white/[0.08] text-[11px] text-[var(--text-primary)] break-all">
              剪映草稿已导出至：{jyResult}
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              onClick={() => void handleExportJianying()}
              className="flex-1 py-2 rounded-lg bg-[var(--bg-hover)] hover:bg-[var(--bg-elevated)] border border-white/[0.08] text-[var(--text-primary)] font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <FileCode className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>剪映草稿</span>
            </button>
            <button
              disabled={renderJob?.status === 'running'}
              onClick={handleExportMp4}
              className="flex-1 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent)] disabled:opacity-50 text-white font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出 MP4</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
