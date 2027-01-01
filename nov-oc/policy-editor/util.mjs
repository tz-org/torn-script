// 策略编辑器内共享的小工具（零依赖、标准 ESM）。

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message !== '') return error.message;
  return String(error);
}

/** 把校验问题里的当前值格式化为可读文本（undefined 显示「（缺失）」）；可选最大长度截断。 */
export function formatIssueValue(value, maxLength) {
  if (value === undefined) return '（缺失）';
  let text;
  try {
    const json = JSON.stringify(value);
    text = json === undefined ? String(value) : json;
  } catch {
    text = String(value);
  }
  return typeof maxLength === 'number' && text.length > maxLength
    ? `${text.slice(0, maxLength)}…`
    : text;
}
