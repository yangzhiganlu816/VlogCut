import {executeIntelligence} from '@vlogcut/server';
import { compactTimeline, look, perceive, type TimelineQuery, type PerceptionQuery, type LookQuery } from '@vlogcut/server';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActorSource,
  ExportOptions,
  GpuCapabilities,
  LutFileInfo,
  MediaFileInfo,
  ProjectDocument,
  QaReviewEntry,
  ShotbookItem,
} from '@vlogcut/core';
import {
  detectBeats,
  detectGpuCapabilities,
  detectSilences,
  probeMedia,
  renderProjectToMp4,
} from '@vlogcut/media';
import { ProjectStore, type ProjectSnapshot, type ProjectSummary } from '@vlogcut/server';

export class StudioBridge {
  readonly studioUrl: string;
  readonly localStore: ProjectStore;
  readonly actor: ActorSource;

  constructor(options: { studioUrl?: string; projectsDir?: string; actor?: ActorSource } = {}) {
    this.studioUrl = (options.studioUrl ?? process.env.VLOGCUT_STUDIO_URL ?? 'http://127.0.0.1:4310').replace(/\/$/, '');
    this.localStore = new ProjectStore(options.projectsDir);
    this.actor = options.actor ?? ((process.env.VLOGCUT_AGENT_SOURCE as ActorSource) || 'antigravity');
  }

  async isStudioAlive(): Promise<boolean> {
    if (process.env.VLOGCUT_HEADLESS === '1') return false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 500);
      const res = await fetch(`${this.studioUrl}/api/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }

  private async requestJson<T>(urlPath: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.studioUrl}${urlPath}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(data.error || `Studio API HTTP ${res.status}`);
    }
    return data as T;
  }

  async listProjects(): Promise<{ mode: 'live-studio' | 'headless'; studioUrl: string; projects: ProjectSummary[] }> {
    if (await this.isStudioAlive()) {
      const data = await this.requestJson<{ projects: ProjectSummary[] }>('/api/projects');
      return { mode: 'live-studio', studioUrl: this.studioUrl, projects: data.projects };
    }
    await this.localStore.ensureDefaultDemoProject();
    return {
      mode: 'headless',
      studioUrl: this.studioUrl,
      projects: this.localStore.listProjects(),
    };
  }

  async createProject(params: { id?: string; name: string; width?: number; height?: number; fps?: number }): Promise<ProjectSnapshot> {
    if (await this.isStudioAlive()) {
      return this.requestJson<ProjectSnapshot>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    }
    const doc = this.localStore.createProject(params);
    return this.localStore.loadProject(doc.id);
  }

  async getProject(projectId: string): Promise<ProjectSnapshot> {
    if (await this.isStudioAlive()) {
      return this.requestJson<ProjectSnapshot>(`/api/projects/${encodeURIComponent(projectId)}`);
    }
    await this.localStore.ensureDefaultDemoProject();
    return this.localStore.loadProject(projectId);
  }

  async executeOp(
    projectId: string,
    payload: { type: string; [key: string]: unknown }
  ): Promise<{ snapshot: ProjectSnapshot; summary: string; extra?: unknown; mode: 'live-studio' | 'headless' }> {
    const body: { type: string; source: ActorSource; [key: string]: unknown } = {
      ...payload,
      source: (payload.source as ActorSource | undefined) ?? this.actor,
    };
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ snapshot: ProjectSnapshot; summary: string; extra?: unknown }>(
        `/api/projects/${encodeURIComponent(projectId)}/ops`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      return { ...res, mode: 'live-studio' };
    }
    const res = await this.localStore.executeOp(projectId, body);
    return { ...res, mode: 'headless' };
  }

  async importMedia(projectId: string, filePath: string, targetName?: string): Promise<MediaFileInfo> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ imported: MediaFileInfo }>(
        `/api/projects/${encodeURIComponent(projectId)}/media/import-local`,
        { method: 'POST', body: JSON.stringify({ filePath, targetName }) }
      );
      return res.imported;
    }
    if (!fs.existsSync(filePath)) {
      throw new Error(`Local file not found: ${filePath}`);
    }
    const name = (targetName?.trim() || path.basename(filePath)).replace(/[<>:"/\\|?*]/g, '_');
    if (!name || name === '.' || name === '..') throw new Error('Invalid target filename.');
    const assetsDir = path.join(this.localStore.getProjectDir(projectId), 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const dest = this.localStore.resolveSafeProjectFile(projectId, `assets/${name}`);
    if (path.resolve(filePath) !== path.resolve(dest)) {
      if(fs.existsSync(dest))throw Error('同名素材已存在，请指定不同的 targetName');
      fs.copyFileSync(filePath, dest,fs.constants.COPYFILE_EXCL);
    }
    return probeMedia(dest, `assets/${name}`);
  }

  async probeMedia(projectId: string, src: string): Promise<MediaFileInfo> {
    if (await this.isStudioAlive()) {
      return this.requestJson<MediaFileInfo>(
        `/api/projects/${encodeURIComponent(projectId)}/media/probe?src=${encodeURIComponent(src)}`
      );
    }
    const abs = this.localStore.resolveSafeProjectFile(projectId, src);
    return probeMedia(abs, src);
  }

  async detectSilences(projectId: string, src: string, noiseDb?: number, minDuration?: number) {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ silences: Array<{ start: number; end: number; duration: number }> }>(
        `/api/projects/${encodeURIComponent(projectId)}/media/detect-silences`,
        { method: 'POST', body: JSON.stringify({ src, noiseDb, minDuration }) }
      );
    }
    const abs = this.localStore.resolveSafeProjectFile(projectId, src);
    const silences = await detectSilences(abs, { noiseDb, minDuration });
    return { silences };
  }

  private async agentRequest<T>(id:string,route:string,params:object,local:()=>T|Promise<T>):Promise<T> {
    if (await this.isStudioAlive()) return this.requestJson<T>(`/api/projects/${encodeURIComponent(id)}/${route}`,
      {method:'POST',body:JSON.stringify(params)});
    if (id==='demo-vlog' && !fs.existsSync(this.localStore.resolveSafeProjectFile(id,'film.html')))
      await this.localStore.ensureDefaultDemoProject();
    return local();
  }
  async evidenceBytes(id:string,image:string){
    if(await this.isStudioAlive()){
      const r=await fetch(this.studioUrl+'/api/projects/'+encodeURIComponent(id)+'/files/'+image,{redirect:'error'});
      if(!r.ok)throw Error('图像缓存过期，请重新请求');return Buffer.from(await r.arrayBuffer());
    }
    return fs.promises.readFile(this.localStore.resolveSafeProjectFile(id,image));
  }
  intelligence(id:string,op:string,args:unknown){return this.agentRequest(id,'intelligence',{op,args},()=>executeIntelligence(this.localStore,id,op,args))}
  getDigest(id:string,query:TimelineQuery) {
    return this.agentRequest(id,'timeline-digest',query,()=>compactTimeline(this.localStore,id,query));
  }
  perception(id:string,query:PerceptionQuery) {
    return this.agentRequest(id,'perception',query,()=>perceive(this.localStore,id,query));
  }
  captureFrame(id:string,query:LookQuery) {
    return this.agentRequest(id,'look',query,()=>look(this.localStore,id,query));
  }

  async resolveAnnotation(projectId: string, annotationId: string, status: 'open' | 'resolved' = 'resolved') {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ annotation: unknown }>(
        `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(annotationId)}`,
        { method: 'PATCH', body: JSON.stringify({ status }) }
      );
    }
    const annotation = await this.localStore.updateAnnotation(projectId, annotationId, { status });
    return { annotation };
  }

  async renderProject(projectId: string, opts: ExportOptions = {}) {
    const snap = await this.getProject(projectId);
    return renderProjectToMp4(snap.projectDir, snap.project as ProjectDocument, opts);
  }

  async setAiCursor(projectId: string, time: number, label: string) {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ ok: boolean; cursor: unknown }>(
        `/api/projects/${encodeURIComponent(projectId)}/ai-cursor`,
        { method: 'POST', body: JSON.stringify({ agent: this.actor, time, label }) }
      );
    }
    return { ok: true, cursor: { agent: this.actor, time, label } };
  }

  async seekPlayhead(projectId: string, time: number) {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ ok: boolean; time: number }>(
        `/api/projects/${encodeURIComponent(projectId)}/playhead`,
        { method: 'POST', body: JSON.stringify({ time }) }
      );
    }
    return { ok: true, time };
  }

  async detectBeats(projectId: string, src: string, minInterval?: number, sensitivity?: number) {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ bpm: number; beats: number[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/media/detect-beats`,
        { method: 'POST', body: JSON.stringify({ src, minInterval, sensitivity }) }
      );
    }
    const abs = this.localStore.resolveSafeProjectFile(projectId, src);
    return detectBeats(abs, { minInterval, sensitivity });
  }

  async getShotbook(projectId: string): Promise<ShotbookItem[]> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ shotbook: ShotbookItem[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/shotbook`
      );
      return res.shotbook;
    }
    return this.localStore.listShotbook(projectId);
  }

  async saveShotbook(projectId: string, shotbook: ShotbookItem[]): Promise<ShotbookItem[]> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ shotbook: ShotbookItem[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/shotbook`,
        { method: 'PUT', body: JSON.stringify({ shotbook, source: this.actor }) }
      );
      return res.shotbook;
    }
    return this.localStore.saveShotbook(projectId, shotbook, this.actor);
  }

  async updateShotbookItem(projectId: string, itemId: string, patch: Partial<ShotbookItem>): Promise<ShotbookItem> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ item: ShotbookItem }>(
        `/api/projects/${encodeURIComponent(projectId)}/shotbook/${encodeURIComponent(itemId)}`,
        { method: 'PATCH', body: JSON.stringify({ ...patch, source: this.actor }) }
      );
      return res.item;
    }
    return this.localStore.updateShotbookItem(projectId, itemId, patch, this.actor);
  }

  async getQaReviews(projectId: string): Promise<QaReviewEntry[]> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ qaReviews: QaReviewEntry[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/qa-reviews`
      );
      return res.qaReviews;
    }
    return this.localStore.listQaReviews(projectId);
  }

  async addQaReview(projectId: string, entry: Omit<QaReviewEntry, 'id' | 'createdAt'>): Promise<QaReviewEntry> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ qaReview: QaReviewEntry }>(
        `/api/projects/${encodeURIComponent(projectId)}/qa-reviews`,
        { method: 'POST', body: JSON.stringify({ ...entry, source: this.actor }) }
      );
      return res.qaReview;
    }
    return this.localStore.addQaReview(projectId, entry, this.actor);
  }

  async getGpuInfo(): Promise<GpuCapabilities> {
    if (await this.isStudioAlive()) {
      return this.requestJson<GpuCapabilities>('/api/system/gpu');
    }
    return detectGpuCapabilities();
  }

  async generateProxies(projectId: string, force = false) {
    if (await this.isStudioAlive()) {
      return this.requestJson<{ generated: unknown[]; mediaFiles: MediaFileInfo[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/media/generate-proxies`,
        { method: 'POST', body: JSON.stringify({ force }) }
      );
    }
    const generated = await this.localStore.generateAllProxies(projectId, { force });
    const mediaFiles = await this.localStore.listMediaFiles(projectId);
    return { generated, mediaFiles };
  }

  async listLuts(projectId: string): Promise<LutFileInfo[]> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ luts: LutFileInfo[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/luts`
      );
      return res.luts;
    }
    return this.localStore.listLutFiles(projectId);
  }

  async importLut(projectId: string, filePath: string, targetName?: string): Promise<LutFileInfo> {
    if (await this.isStudioAlive()) {
      const res = await this.requestJson<{ lut: LutFileInfo }>(
        `/api/projects/${encodeURIComponent(projectId)}/luts/import`,
        { method: 'POST', body: JSON.stringify({ filePath, targetName }) }
      );
      return res.lut;
    }
    return this.localStore.importLocalLut(projectId, filePath, targetName);
  }
}
