// 策略编辑器只读展示岗位权重：只从数据制品读取 INFLUENCE，不读策略表、不写任何内容。

import { isPlainObject } from './util.mjs';

/** 从 data.json 内容取出 INFLUENCE；结构不合法返回 null。 */
export function extractWeights(dataJson) {
  if (!isPlainObject(dataJson)) return null;
  const influence = dataJson.INFLUENCE;
  if (!isPlainObject(influence)) return null;
  return influence;
}

/** 读取某 OC 某岗位的原始权重；缺失或非有限数字返回 null。 */
export function getWeight(weights, ocName, slotLabel) {
  if (!isPlainObject(weights)) return null;
  const slotWeights = weights[ocName];
  if (!isPlainObject(slotWeights) || !Object.prototype.hasOwnProperty.call(slotWeights, slotLabel)) return null;
  const value = slotWeights[slotLabel];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 界面展示用四舍五入取整；缺失返回 '—'。 */
export function formatWeight(weight) {
  if (typeof weight !== 'number' || !Number.isFinite(weight)) return '—';
  return String(Math.round(weight));
}

/** 权重文案：有值四舍五入取整，缺失统一显示「权重 —」。 */
export function formatWeightLabel(weight) {
  return `权重 ${formatWeight(weight)}`;
}

/** 添加岗位下拉文案：缺失显示「岗位名 · 权重 —」。 */
export function formatSlotOption(label, weight) {
  return `${label} · ${formatWeightLabel(weight)}`;
}
