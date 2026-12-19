export interface ReviewCompareResult {
  reviewId?: string;
  planId?: string;
  verificationStatus?: string;
  passed?: boolean;
  openIssues?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface ReviewSyncState {
  reviewData: ReviewCompareResult | null;
  error: string;
  hasLoadError: boolean;
  targetPlanId?: string;
}

/**
 * Race-safe review.compare loader for Studio QAPane.
 * Discards stale responses/errors and clears prior HUMAN_APPROVED display on fetch failure.
 */
export function createReviewSyncController(
  fetcher: (projectId: string, args: { planId?: string }) => Promise<ReviewCompareResult>,
  onState: (state: ReviewSyncState) => void,
) {
  let reqSeq = 0;
  let activeProject = '';
  let state: ReviewSyncState = {
    reviewData: null,
    error: '',
    hasLoadError: false,
    targetPlanId: undefined,
  };

  const emit = (patch: Partial<ReviewSyncState>) => {
    state = { ...state, ...patch };
    onState({ ...state });
  };

  return {
    setProject(projectId: string, planId?: string) {
      if (activeProject === projectId && (planId === undefined || planId === state.targetPlanId)) return;
      activeProject = projectId;
      reqSeq += 1;
      emit({
        reviewData: null,
        error: '',
        hasLoadError: false,
        targetPlanId: planId,
      });
    },
    invalidate() {
      reqSeq += 1;
    },
    async load(projectId: string, opts: { planId?: string; clearError?: boolean } = {}) {
      if (projectId !== activeProject) {
        activeProject = projectId;
        state = { reviewData: null, error: '', hasLoadError: false, targetPlanId: opts.planId };
      }
      const seq = ++reqSeq;
      if (!projectId) {
        emit({ reviewData: null, targetPlanId: undefined });
        return null;
      }
      if (opts.clearError) {
        emit({ error: '', hasLoadError: false });
      }
      const targetPlanId = opts.planId ?? state.targetPlanId;
      try {
        const res = await fetcher(projectId, targetPlanId ? { planId: targetPlanId } : {});
        if (seq !== reqSeq || projectId !== activeProject) return null;
        if (!res || typeof res.verificationStatus !== 'string') {
          emit({ reviewData: null });
          return null;
        }
        const nextPlanId = typeof res.planId === 'string' && res.planId ? res.planId : targetPlanId;
        emit({
          reviewData: res,
          targetPlanId: nextPlanId,
          ...(state.hasLoadError ? { error: '', hasLoadError: false } : {}),
        });
        return res;
      } catch (err) {
        if (seq !== reqSeq || projectId !== activeProject) return null;
        const msg = err instanceof Error ? err.message : '读取审片状态失败';
        const isMissing = msg.includes('尚未创建审片记录');
        emit({
          reviewData: null,
          error: isMissing ? (state.hasLoadError ? '' : state.error) : msg,
          hasLoadError: !isMissing,
        });
        return null;
      }
    },
    getState(): ReviewSyncState {
      return { ...state };
    },
  };
}
