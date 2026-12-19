import { countTextTokens } from './compact-codec.js';

// 可覆盖的测算参数，不代表供应商实时账单。视觉按原始像素分块，不改变图像。
export const modelTiers = {
  economy: { textPerMillion: 0.4, visionPerMillion: 0.4, base: 85, tile: 170 },
  standard: { textPerMillion: 2.5, visionPerMillion: 2.5, base: 85, tile: 170 },
  premium: { textPerMillion: 10, visionPerMillion: 10, base: 85, tile: 170 },
};
export interface BudgetOptions {
  tier?: keyof typeof modelTiers;
  rates?: Partial<typeof modelTiers.standard>;
  maxTokens?: number;
  maxUsd?: number;
  hardLimit?: boolean;
}
export class BudgetExceededError extends Error {
  constructor(readonly estimate: ReturnType<BudgetGuard['snapshot']>) {
    super(`超过手动预算，需用户放行：${estimate.totalTokens} tokens / $${estimate.estimatedUsd.toFixed(6)}`);
    this.name = 'BudgetExceededError';
  }
}
export class BudgetGuard {
  private text = 0;
  private vision = 0;
  private readonly rates;
  constructor(private readonly config: BudgetOptions = {}) {
    this.rates = { ...modelTiers[config.tier ?? 'standard'], ...config.rates };
    for (const n of [config.maxTokens, config.maxUsd, ...Object.values(this.rates)]) {
      if (n !== undefined && (!Number.isFinite(n) || n < 0)) throw new RangeError('预算或单价无效');
    }
  }
  snapshot(text = this.text, vision = this.vision) {
    const totalTokens = text + vision;
    const estimatedUsd = (text * this.rates.textPerMillion + vision * this.rates.visionPerMillion) / 1e6;
    const warning =
      totalTokens >= (this.config.maxTokens ?? 230000) || estimatedUsd >= (this.config.maxUsd ?? Infinity);
    return {
      tier: this.config.tier ?? 'standard',
      encoding: 'o200k_base',
      rates: { ...this.rates },
      maxTokens: this.config.maxTokens ?? 230000,
      maxUsd: this.config.maxUsd,
      hardLimit: !!this.config.hardLimit,
      textTokens: text,
      visionTokens: vision,
      totalTokens,
      estimatedUsd,
      warning,
    };
  }
  record(text: string, images: { width: number; height: number }[] = []) {
    let vision = this.vision;
    for (const { width, height } of images) {
      if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) throw new RangeError('图像尺寸无效');
      vision += this.rates.base + Math.ceil(width / 512) * Math.ceil(height / 512) * this.rates.tile;
    }
    const next = this.snapshot(this.text + countTextTokens(text), vision);
    if (next.warning && this.config.hardLimit) throw new BudgetExceededError(next);
    this.text = next.textTokens;
    this.vision = vision;
    return next;
  }
  recordReceipt(text: string) {
    this.text += countTextTokens(text);
  }
  recordText(text: string) {
    return this.record(text);
  }
  recordVision(width: number, height: number) {
    return this.record('', [{ width, height }]);
  }
}
