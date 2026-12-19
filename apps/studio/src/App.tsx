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

