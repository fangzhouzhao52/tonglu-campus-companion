/**
 * 发布前的内容安全扫描（纯函数，不读写存储）。
 *
 * 这里是最小可行的本地规则：只做关键词与联系方式提示，不是审核系统，
 * 不能替代人工判断，也不会把内容上传到任何服务端。
 */

/** 高危词：命中即建议阻止发布（面向校园互助场景的常见风险）。 */
export const BLOCKED_TERMS: readonly string[] = [
  '代考',
  '替考',
  '代写论文',
  '代写',
  '代刷',
  '刷单',
  '刷信誉',
  '刷好评',
  '校园贷',
  '高利贷',
  '网贷',
  '裸贷',
  '博彩',
  '赌博',
  '赌球',
  '私彩',
  '约炮',
  '裸聊',
  '毒品',
  '冰毒',
  '枪支',
  '仿真枪',
  '出售答案',
  '卖答案',
  '考试答案',
  '招聘费',
  '传销',
  '洗钱',
  '代开发票',
  '办证',
];

const PHONE_PATTERN = /(^|\D)(1[3-9]\d{9})(?!\d)/;
const QQ_PATTERN = /(^|\D)([1-9]\d{4,10})(?!\d)/;
const WECHAT_PATTERN = /(微信|weixin|wx|vx|薇信|加\s*V)/i;

export function scanText(text: string): { blocked: string[]; warns: string[] } {
  const source = typeof text === 'string' ? text : '';
  const blocked: string[] = [];
  BLOCKED_TERMS.forEach((term) => {
    if (source.includes(term) && !blocked.includes(term)) blocked.push(term);
  });

  const warns: string[] = [];
  const addWarn = (label: string) => {
    if (!warns.includes(label)) warns.push(label);
  };

  if (PHONE_PATTERN.test(source)) addWarn('手机号');
  if (WECHAT_PATTERN.test(source)) addWarn('微信号');
  if (QQ_PATTERN.test(source)) addWarn('QQ 号');
  if (source.includes('二维码')) addWarn('二维码');
  if (source.includes('转账') || source.includes('汇款') || source.includes('代付')) addWarn('转账要求');
  if (source.includes('红包')) addWarn('红包诱导');
  if (source.includes('押金')) addWarn('押金要求');

  return { blocked, warns };
}

/** 手机号脱敏为 138****1234，QQ 号只保留首尾各两位。 */
export function maskContact(text: string): string {
  if (typeof text !== 'string' || !text) return '';
  const withoutPhone = text.replace(
    /(^|\D)(1[3-9]\d{9})(?!\d)/g,
    (_match, lead: string, phone: string) => `${lead}${phone.slice(0, 3)}****${phone.slice(-4)}`,
  );
  return withoutPhone.replace(
    /(^|\D)([1-9]\d{4,10})(?!\d)/g,
    (_match, lead: string, digits: string) => `${lead}${digits.slice(0, 2)}${'*'.repeat(digits.length - 4)}${digits.slice(-2)}`,
  );
}

export function describeScan(blocked: string[], warns: string[]): string {
  if (blocked.length > 0) {
    const preview = blocked.slice(0, 3).join('、');
    const rest = blocked.length > 3 ? ` 等 ${blocked.length} 项` : '';
    return `检测到高危内容：${preview}${rest}，这类内容不能发布，请先删除相关表述。`;
  }
  if (warns.length > 0) {
    return `未发现高危词，但检测到${warns.join('、')}，建议删去联系方式与金额要求，改到线下自行核对。`;
  }
  return '未发现高危词与联系方式风险，可以继续发布。';
}
