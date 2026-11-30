/**
 * テンプレートの工程の並びを、人が読める1行にする。
 * 例: 「作成（自分・3日） → 1日空けて → サイン取（サイン取・2日）」
 * 日数は稼働日。
 */
import type { TemplateStep } from '../types/gantt';
import { getOwnerLabel } from './ownerStore';

export function describeTemplateSteps(steps: readonly TemplateStep[]): string {
  return steps
    .map((step, index) => {
      const body = `${step.text}（${getOwnerLabel(step.owner_id)}・${step.duration}日）`;
      return index > 0 && step.gap > 0 ? `${step.gap}日空けて → ${body}` : body;
    })
    .join(' → ');
}
