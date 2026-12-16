import { RuleConfig } from './Models';

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  deadlineThresholdHours: 24,
  strictMode: false,
  urgentKeywords: ['紧急', '立即', '马上', '务必', '截止', '到期'],
  decisionKeywords: ['请确认', '需要确认', '需要拍板', '是否同意', '请回复', '确认'],
  noiseKeywords: ['收到', '谢谢', '食堂', '优惠', '相册', '篮球', '闲聊', '无需处理'],
  summaryKeywords: ['纪要', '汇总', '答疑', '报名表', '闭馆', '整理'],
  conflictEnabled: true,
  fallbackOnly: false
};

export function cloneDefaultRules(): RuleConfig {
  return {
    deadlineThresholdHours: DEFAULT_RULE_CONFIG.deadlineThresholdHours,
    strictMode: DEFAULT_RULE_CONFIG.strictMode,
    urgentKeywords: [...DEFAULT_RULE_CONFIG.urgentKeywords],
    decisionKeywords: [...DEFAULT_RULE_CONFIG.decisionKeywords],
    noiseKeywords: [...DEFAULT_RULE_CONFIG.noiseKeywords],
    summaryKeywords: [...DEFAULT_RULE_CONFIG.summaryKeywords],
    conflictEnabled: DEFAULT_RULE_CONFIG.conflictEnabled,
    fallbackOnly: DEFAULT_RULE_CONFIG.fallbackOnly
  };
}
