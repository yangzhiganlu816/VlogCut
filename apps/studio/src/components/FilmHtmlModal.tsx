import React, { useEffect, useState } from 'react';
import { Code2, Save, X } from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';

export const FilmHtmlModal: React.FC = () => {
  const { showFilmHtmlModal, setModal, filmHtml, saveFilmHtml } = useEditorStore();
  const [draft, setDraft] = useState(filmHtml);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(filmHtml);
  }, [filmHtml, showFilmHtmlModal]);

  const dirty = draft !== filmHtml;
  const close = () => {
    if (saving) return;
    if (dirty && !window.confirm('film.html 有未保存修改，确定放弃并关闭？')) return;
    setModal('filmHtml', false);
  };

  useEffect(() => {
    if (!showFilmHtmlModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!showFilmHtmlModal) return null;

  return (
    <div
      className="vc-modal-backdrop fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4"
      onMouseDown={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="film.html 工程源码"
        onMouseDown={(e) => e.stopPropagation()}
        className="vc-modal-surface w-full max-w-4xl bg-[var(--bg-elevated)]/95 backdrop-blur-2xl border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
            <Code2 className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>film.html 工程源码</span>
          </div>
          <button
            disabled={saving}
            aria-label="关闭 film.html"
            onClick={close}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex-1 flex flex-col gap-3 min-h-0">
          <p className="text-[12px] text-[var(--text-secondary)]">
            OpenFilm 标准工程文件。Antigravity、Codex 或手动修改保存此文件，都会实时同步时间轴。
          </p>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[380px] w-full bg-[var(--bg-panel)] border border-white/[0.08] rounded-xl p-3.5 font-mono text-[12px] text-[var(--text-primary)] leading-relaxed focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button
              disabled={saving}
              onClick={close}
              className="px-4 py-2 rounded-lg bg-[var(--bg-hover)] hover:bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
            >
              关闭
            </button>
            <button
              disabled={saving}
              onClick={() => {
                void (async () => {
                  setSaving(true);
                  try {
                    if (await saveFilmHtml(draft)) setModal('filmHtml', false);
                  } finally {
                    setSaving(false);
                  }
                })();
              }}
              className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent)] disabled:opacity-50 text-white text-[12px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '保存中…' : '保存并同步'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
