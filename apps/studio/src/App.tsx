import React, { useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { AssetPanel } from './components/AssetPanel';
import { PlayerStage } from './components/PlayerStage';
import { InspectorPanel } from './components/InspectorPanel';
import { Timeline } from './components/Timeline';
import { AiConnectModal } from './components/AiConnectModal';
import { ExportModal } from './components/ExportModal';
import { FilmHtmlModal } from './components/FilmHtmlModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { useEditorStore } from './store/useEditorStore';

export const App: React.FC = () => {
  const { init } = useEditorStore();

  useEffect(() => {
    const saved = localStorage.getItem('vlogcut_theme') === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = saved;
    void init();
  }, [init]);

  return (
    <div className="h-screen w-screen bg-[#0A0A0C] text-[#F5F5F7] flex flex-col overflow-hidden">
      <TopBar />
      <FirstRun />

      {/* 3-Column Apple Pro Workbench */}
      <div className="studio-workspace flex-1 flex min-h-0 overflow-hidden">
        <AssetPanel />
        <PlayerStage />
        <InspectorPanel />
      </div>

      {/* Bottom Multi-Track Timeline */}
      <Timeline />

      {/* macOS Frosted Sheets */}
      <AiConnectModal />
      <ExportModal />
      <FilmHtmlModal />
      <ShortcutsModal />

    </div>
  );
};

export default App;


function FirstRun() {
  const [visible, setVisible] = React.useState(() => localStorage.getItem('vc-welcome-v1') !== 'done');
  const setModal = useEditorStore(s => s.setModal);
  if (!visible) return null;
  function dismiss() { localStorage.setItem('vc-welcome-v1','done'); setVisible(false); }
  return <div className="flex items-center justify-center flex-wrap gap-3 px-3 py-2 bg-[var(--bg-elevated)] text-xs text-[var(--text-primary)]">
    <span>先导入素材即可剪辑。需要 AI 粗剪？</span>
    <button className="text-[var(--accent)] font-medium" onClick={()=>{dismiss();setModal('ai',true)}}>检测环境并接入</button>
    <button className="text-[var(--text-secondary)]" onClick={dismiss}>跳过</button>
  </div>;
}