import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import {
  DecisionStatus,
  RawMessage,
  RuleConfig,
  SampleBatch,
  TriageLevel,
  TriageResult,
  TriageSummary
} from '../core/Models';
import { cloneDefaultRules } from '../core/DefaultRules';
import { validateSampleBatch } from '../core/ContractValidator';
import { buildTriageSummary, triageMessages } from '../core/RuleEngine';
import { parseImportedJson, parsePastedMessages } from '../core/ImportParser';
import {
  applyDecision,
  filterResults,
  findMessageById,
  levelLabel,
  preserveDecisionStatuses,
  ResultFilter,
  statusLabel
} from '../core/DecisionStore';
import {
  createRuleDraft,
  RuleDraft,
  validateRuleDraft
} from '../core/RulesCodec';
import {
  AgentRunResult,
  AgentTraceStep,
  LlmConfig,
  runAgentTriage
} from '../core/AgentCore';
import { OpenAiCompatibleClient } from '../services/LlmHttpClient';
import { buildSystemPayload } from '../core/SystemPayloads';
import { NotificationService, NotificationSyncResult } from '../services/NotificationService';
import { CardService, CardUpdateResult } from '../services/CardService';
import { AppStateStore } from '../services/AppStateStore';
import {
  PersistedLoadResult,
  PersistedState
} from '../core/PersistenceCodec';

const COLOR_PRIMARY = '#175CD3';
const COLOR_TEXT = '#101828';
const COLOR_MUTED = '#667085';
const COLOR_BORDER = '#E4E7EC';
const COLOR_BACKGROUND = '#F3F6FB';
const COLOR_CARD = '#FFFFFF';
const COLOR_L0 = '#475467';
const COLOR_L1 = '#027A48';
const COLOR_L2 = '#B42318';

@Entry
@Component
struct Index {
  @State activeTab: number = 0;
  @StorageProp('launchTab') launchTab: number = 0;
  @State rules: RuleConfig = cloneDefaultRules();
  @State referenceTime: string = '2026-12-16T09:00:00+08:00';
  @State messages: RawMessage[] = [];
  @State results: TriageResult[] = [];
  @State summary: TriageSummary = { total: 0, l0: 0, l1: 0, l2: 0, pending: 0 };
  @State filter: ResultFilter = 'ALL';
  @State modeText: string = '本地规则模式';
  @State statusMessage: string = '正在加载内置样例...';
  @State isLoading: boolean = false;
  @State importMode: string = '';
  @State inputText: string = '';
  @State jsonText: string = '';
  @State importSequence: number = 0;

  @State thresholdDraft: string = '24';
  @State strictModeDraft: boolean = false;
  @State conflictEnabledDraft: boolean = true;
  @State fallbackOnlyDraft: boolean = false;
  @State urgentDraft: string = '';
  @State decisionDraft: string = '';
  @State noiseDraft: string = '';
  @State summaryDraft: string = '';
  @State agentCommand: string = '按严格模式分诊，把时间变更和需要我拍板的事项列出来';
  @State llmEndpoint: string = 'https://api.deepseek.com/chat/completions';
  @State llmModel: string = 'deepseek-chat';
  @State llmApiKey: string = '';
  @State agentTrace: AgentTraceStep[] = [];
  @State clarificationQuestion: string = '';
  @State agentWarning: string = '';
  @State isAgentRunning: boolean = false;
  @State notificationStatus: string = '尚未请求通知权限';
  @State cardStatus: string = '添加服务卡片后自动同步';
  @State storageStatus: string = '正在读取本地数据...';

  aboutToAppear(): void {
    if (this.launchTab === 1) {
      this.activeTab = 1;
      AppStorage.setOrCreate('launchTab', 0);
    }
    this.syncRuleDrafts(this.rules);
    this.bootstrap();
  }

  onPageShow(): void {
    if (this.launchTab === 1) {
      this.activeTab = 1;
      AppStorage.setOrCreate('launchTab', 0);
    }
  }

  onPageHide(): void {
    this.persistCurrentState();
  }

  private async bootstrap(): Promise<void> {
    const restored = await this.restorePersistedState();
    if (!restored) {
      await this.loadSampleBatch();
    }
  }

  private async restorePersistedState(): Promise<boolean> {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const loaded: PersistedLoadResult = await AppStateStore.load(context, cloneDefaultRules());
      if (!loaded.ok) {
        if (loaded.hasData) {
          this.storageStatus = `本地数据不可用（${loaded.error}），已回退样例`;
          this.statusMessage = '本地数据损坏，已回退内置样例';
        } else {
          this.storageStatus = loaded.error.length > 0 ? loaded.error : '本地存储就绪';
        }
        return false;
      }
      this.rules = loaded.state.rules;
      this.syncRuleDrafts(this.rules);
      this.messages = loaded.state.messages;
      this.results = loaded.state.results;
      this.referenceTime = loaded.state.referenceTime;
      this.summary = buildTriageSummary(this.results);
      if (loaded.state.llmEndpoint.length > 0) {
        this.llmEndpoint = loaded.state.llmEndpoint;
      }
      if (loaded.state.llmModel.length > 0) {
        this.llmModel = loaded.state.llmModel;
      }
      this.modeText = '本地恢复';
      this.statusMessage = `已恢复本地数据：${this.messages.length} 条消息，待决策 ${this.summary.pending} 条`;
      this.storageStatus = '已恢复本地保存的规则、消息与待决策状态';
      this.notificationStatus = '已恢复上次待决策状态';
      const payload = buildSystemPayload(this.results);
      const cardResult: CardUpdateResult = await CardService.updateCard(context, payload.card);
      this.cardStatus = cardResult.updated > 0
        ? `服务卡片已同步（${cardResult.updated} 个）`
        : '添加服务卡片后自动同步';
      return true;
    } catch (error) {
      this.storageStatus = '读取本地存储失败，已回退样例';
      return false;
    }
  }

  private async persistCurrentState(successMessage: string = '本地状态已保存'): Promise<void> {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const state: PersistedState = {
        rules: this.rules,
        messages: this.messages,
        results: this.results,
        referenceTime: this.referenceTime,
        llmEndpoint: this.llmEndpoint,
        llmModel: this.llmModel
      };
      const saved = await AppStateStore.save(context, state);
      this.storageStatus = saved ? successMessage : '本地存储失败，本次会话数据仍可使用';
    } catch (error) {
      this.storageStatus = '本地存储失败，本次会话数据仍可使用';
    }
  }

  private syncRuleDrafts(rules: RuleConfig): void {
    const draft: RuleDraft = createRuleDraft(rules);
    this.thresholdDraft = draft.deadlineThresholdHours;
    this.strictModeDraft = draft.strictMode;
    this.conflictEnabledDraft = draft.conflictEnabled;
    this.fallbackOnlyDraft = draft.fallbackOnly;
    this.urgentDraft = draft.urgentKeywords;
    this.decisionDraft = draft.decisionKeywords;
    this.noiseDraft = draft.noiseKeywords;
    this.summaryDraft = draft.summaryKeywords;
  }

  private async loadSampleBatch(): Promise<void> {
    this.isLoading = true;
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const bytes: Uint8Array = await context.resourceManager.getRawFileContent('sample_messages.json');
      const decoder: util.TextDecoder = util.TextDecoder.create('utf-8');
      const text: string = decoder.decodeToString(bytes);
      const batch: SampleBatch = JSON.parse(text) as SampleBatch;
      const validation = validateSampleBatch(batch);
      if (!validation.valid) {
        this.statusMessage = `样例校验失败：${validation.errors.join('；')}`;
        this.isLoading = false;
        return;
      }
      this.referenceTime = batch.referenceTime;
      this.messages = batch.messages;
      this.runTriage('local_fallback');
      this.statusMessage = `已加载内置样例 ${batch.messages.length} 条`;
    } catch (error) {
      this.statusMessage = '内置样例加载失败，请检查 rawfile 资源';
    }
    this.isLoading = false;
  }

  private runTriage(mode: 'agent' | 'local_fallback' = 'local_fallback'): void {
    if (this.messages.length === 0) {
      this.statusMessage = '请先加载样例或导入消息';
      return;
    }
    const batch = triageMessages(this.messages, this.rules, this.referenceTime, mode);
    this.results = preserveDecisionStatuses(this.results, batch.results);
    this.summary = buildTriageSummary(this.results);
    this.modeText = mode === 'agent' ? 'Agent 模式' : '本地规则模式';
    if (mode === 'local_fallback') {
      this.agentTrace = [];
      this.clarificationQuestion = '';
      this.agentWarning = '';
    }
    this.statusMessage = `分诊完成：L2 ${this.summary.l2} 条，待决策 ${this.summary.pending} 条`;
    this.syncSystemSurfaces();
    this.persistCurrentState();
  }

  private async syncSystemSurfaces(): Promise<void> {
    const payload = buildSystemPayload(this.results);
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    const notificationResult: NotificationSyncResult =
      await new NotificationService().sync(payload, context);
    if (notificationResult.status === 'published') {
      this.notificationStatus = `已发送系统通知（${payload.card.pendingCount} 条待决策）`;
    } else if (notificationResult.status === 'cancelled') {
      this.notificationStatus = '待决策已清空，已取消系统通知';
    } else if (notificationResult.status === 'denied') {
      this.notificationStatus = '通知权限未开启，已改用应用内提醒';
    } else {
      this.notificationStatus = '系统通知暂不可用，应用内提醒仍有效';
    }
    const cardResult: CardUpdateResult = await CardService.updateCard(context, payload.card);
    if (cardResult.updated > 0) {
      this.cardStatus = `服务卡片已更新（${cardResult.updated} 个）`;
    } else if (cardResult.total === 0) {
      this.cardStatus = '添加服务卡片后自动同步';
    } else {
      this.cardStatus = '服务卡片更新失败';
    }
  }

  private async runAgentAction(): Promise<void> {
    if (this.messages.length === 0) {
      this.statusMessage = '请先加载样例或导入消息';
      return;
    }
    this.isAgentRunning = true;
    this.modeText = 'Agent 运行中';
    this.statusMessage = '正在调用 LLM 并执行本地工具...';
    const config: LlmConfig = {
      endpoint: this.llmEndpoint.trim(),
      apiKey: this.llmApiKey.trim(),
      model: this.llmModel.trim(),
      timeoutMs: 20000
    };
    const result: AgentRunResult = await runAgentTriage(
      this.agentCommand,
      this.messages,
      this.rules,
      this.referenceTime,
      config,
      new OpenAiCompatibleClient()
    );
    this.results = preserveDecisionStatuses(this.results, result.batch.results);
    this.summary = buildTriageSummary(this.results);
    this.agentTrace = result.trace;
    this.clarificationQuestion = result.clarificationQuestion;
    this.agentWarning = result.warning;
    if (result.batch.mode === 'agent') {
      this.modeText = 'Agent 模式';
      this.statusMessage = `Agent 分诊完成：L2 ${this.summary.l2} 条，待决策 ${this.summary.pending} 条`;
    } else {
      this.modeText = '本地降级模式';
      this.statusMessage = `已切换本地规则：${result.warning}`;
    }
    this.syncSystemSurfaces();
    this.persistCurrentState();
    this.isAgentRunning = false;
  }

  private runLocalTriageAction(): void {
    this.runTriage('local_fallback');
  }

  private handlePasteImport(): void {
    this.importSequence += 1;
    const now: string = new Date().toISOString();
    const parsed = parsePastedMessages(this.inputText, now, `paste_${this.importSequence}`);
    if (!parsed.ok) {
      this.statusMessage = parsed.error;
      return;
    }
    this.referenceTime = parsed.referenceTime;
    this.messages = parsed.messages;
    this.inputText = '';
    this.importMode = '';
    this.filter = 'ALL';
    this.runTriage('local_fallback');
    this.statusMessage = `已导入粘贴消息 ${parsed.messages.length} 条`;
  }

  private handleJsonImport(): void {
    const fallbackTime: string = new Date().toISOString();
    const parsed = parseImportedJson(this.jsonText, fallbackTime);
    if (!parsed.ok) {
      this.statusMessage = parsed.error;
      return;
    }
    this.referenceTime = parsed.referenceTime;
    this.messages = parsed.messages;
    this.jsonText = '';
    this.importMode = '';
    this.filter = 'ALL';
    this.runTriage('local_fallback');
    this.statusMessage = `已导入 JSON 消息 ${parsed.messages.length} 条`;
  }

  private updateDecision(messageId: string, status: DecisionStatus): void {
    this.results = applyDecision(this.results, messageId, status);
    this.summary = buildTriageSummary(this.results);
    this.statusMessage = `事项 ${messageId} 已更新为「${statusLabel(status)}」`;
    this.syncSystemSurfaces();
    this.persistCurrentState();
  }

  private saveModelConfig(): void {
    this.persistCurrentState('模型端点和模型名已保存，API Key 仅保留在当前运行内存');
  }

  private saveRules(): void {
    const draft: RuleDraft = {
      deadlineThresholdHours: this.thresholdDraft,
      strictMode: this.strictModeDraft,
      conflictEnabled: this.conflictEnabledDraft,
      fallbackOnly: this.fallbackOnlyDraft,
      urgentKeywords: this.urgentDraft,
      decisionKeywords: this.decisionDraft,
      noiseKeywords: this.noiseDraft,
      summaryKeywords: this.summaryDraft
    };
    const validation = validateRuleDraft(draft, this.rules);
    if (!validation.ok) {
      this.statusMessage = validation.error;
      return;
    }
    this.rules = validation.rules;
    this.runTriage('local_fallback');
    this.statusMessage = '规则已保存，并已重新分诊';
  }

  private resetRules(): void {
    this.rules = cloneDefaultRules();
    this.syncRuleDrafts(this.rules);
    this.runTriage('local_fallback');
    this.statusMessage = '已恢复默认规则并重新分诊';
  }

  private filteredResults(): TriageResult[] {
    return filterResults(this.results, this.filter);
  }

  private l2Results(): TriageResult[] {
    const items = filterResults(this.results, 'L2');
    return items.sort((left: TriageResult, right: TriageResult) => {
      if (left.status === 'pending' && right.status !== 'pending') {
        return -1;
      }
      if (left.status !== 'pending' && right.status === 'pending') {
        return 1;
      }
      return 0;
    });
  }

  private contentFor(messageId: string): string {
    const message = findMessageById(this.messages, messageId);
    return message ? message.content : '未找到原始消息';
  }

  private senderFor(messageId: string): string {
    const message = findMessageById(this.messages, messageId);
    return message ? `${message.source} · ${message.sender}` : '';
  }

  private levelColor(level: TriageLevel): string {
    if (level === 'L0') {
      return COLOR_L0;
    }
    if (level === 'L1') {
      return COLOR_L1;
    }
    return COLOR_L2;
  }

  private levelBackground(level: TriageLevel): string {
    if (level === 'L0') {
      return '#F2F4F7';
    }
    if (level === 'L1') {
      return '#ECFDF3';
    }
    return '#FEF3F2';
  }

  private statusColor(status: DecisionStatus): string {
    if (status === 'pending') {
      return COLOR_L2;
    }
    if (status === 'adopted') {
      return COLOR_L1;
    }
    return COLOR_MUTED;
  }

  @Builder
  TabBuilder(title: string, index: number) {
    Column({ space: 2 }) {
      Text(index === 0 ? '诊' : index === 1 ? '决' : index === 2 ? '规' : '史')
        .fontSize(18)
        .fontWeight(FontWeight.Bold)
        .fontColor(index === this.activeTab ? COLOR_PRIMARY : COLOR_MUTED)
      Text(title)
        .fontSize(12)
        .fontColor(index === this.activeTab ? COLOR_PRIMARY : COLOR_MUTED)
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }

  @Builder
  LevelPill(level: TriageLevel) {
    Text(levelLabel(level))
      .fontSize(11)
      .fontWeight(FontWeight.Medium)
      .fontColor(this.levelColor(level))
      .backgroundColor(this.levelBackground(level))
      .padding({ left: 8, right: 8, top: 4, bottom: 4 })
      .borderRadius(8)
  }

  @Builder
  StatusPill(status: DecisionStatus) {
    Text(statusLabel(status))
      .fontSize(11)
      .fontWeight(FontWeight.Medium)
      .fontColor(this.statusColor(status))
      .backgroundColor('#F9FAFB')
      .padding({ left: 8, right: 8, top: 4, bottom: 4 })
      .borderRadius(8)
  }

  @Builder
  FilterButton(label: string, filter: ResultFilter) {
    Button(label)
      .fontSize(12)
      .fontColor(this.filter === filter ? '#FFFFFF' : '#344054')
      .backgroundColor(this.filter === filter ? COLOR_PRIMARY : '#E4E7EC')
      .height(34)
      .layoutWeight(1)
      .onClick(() => {
        this.filter = filter;
      })
  }

  @Builder
  ResultCard(result: TriageResult) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text(result.itemKey)
          .fontSize(16)
          .fontWeight(FontWeight.Bold)
          .fontColor(COLOR_TEXT)
          .layoutWeight(1)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        this.LevelPill(result.level)
      }
      .width('100%')

      Text(result.summary)
        .fontSize(14)
        .fontColor(COLOR_TEXT)
        .width('100%')

      Text(`触发原因：${result.triggerReason}`)
        .fontSize(12)
        .fontColor(COLOR_MUTED)
        .width('100%')

      if (result.conflictSummary.length > 0) {
        Text(`冲突说明：${result.conflictSummary}`)
          .fontSize(12)
          .fontColor(COLOR_L2)
          .width('100%')
      }

      if (result.level === 'L2') {
        Text(`原话：${this.contentFor(result.messageId)}`)
          .fontSize(12)
          .fontColor('#344054')
          .width('100%')
        Text(this.senderFor(result.messageId))
          .fontSize(11)
          .fontColor(COLOR_MUTED)
          .width('100%')
        Row() {
          Text(`状态：${statusLabel(result.status)}`)
            .fontSize(12)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.statusColor(result.status))
          Blank()
          Text(`证据：${result.evidenceMessageIds.join(' → ')}`)
            .fontSize(11)
            .fontColor(COLOR_MUTED)
        }
        .width('100%')
      }
    }
    .width('100%')
    .padding(14)
    .backgroundColor(COLOR_CARD)
    .borderRadius(14)
    .border({ width: 1, color: COLOR_BORDER })
  }

  @Builder
  PendingCard(result: TriageResult) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text(result.itemKey)
          .fontSize(17)
          .fontWeight(FontWeight.Bold)
          .fontColor(COLOR_TEXT)
          .layoutWeight(1)
        this.LevelPill(result.level)
        this.StatusPill(result.status)
      }
      .width('100%')

      Text(`原话：${this.contentFor(result.messageId)}`)
        .fontSize(14)
        .fontColor(COLOR_TEXT)
        .width('100%')

      Text(this.senderFor(result.messageId))
        .fontSize(11)
        .fontColor(COLOR_MUTED)
        .width('100%')

      Text(`触发原因：${result.triggerReason}`)
        .fontSize(12)
        .fontColor(COLOR_MUTED)
        .width('100%')

      if (result.conflictSummary.length > 0) {
        Text(`冲突说明：${result.conflictSummary}`)
          .fontSize(13)
          .fontColor(COLOR_L2)
          .width('100%')
      }

      if (result.suggestions.length > 0) {
        Column({ space: 4 }) {
          ForEach(result.suggestions, (suggestion: string, index: number) => {
            Text(`${index + 1}. ${suggestion}`)
              .fontSize(12)
              .fontColor('#344054')
              .width('100%')
          })
        }
        .width('100%')
      }

      if (result.status === 'pending') {
        Row({ space: 8 }) {
          Button('采纳建议')
            .fontSize(12)
            .layoutWeight(1)
            .onClick(() => {
              this.updateDecision(result.messageId, 'adopted');
            })
          Button('暂缓')
            .fontSize(12)
            .backgroundColor('#F2F4F7')
            .fontColor('#344054')
            .layoutWeight(1)
            .onClick(() => {
              this.updateDecision(result.messageId, 'deferred');
            })
          Button('已处理')
            .fontSize(12)
            .backgroundColor(COLOR_PRIMARY)
            .layoutWeight(1)
            .onClick(() => {
              this.updateDecision(result.messageId, 'handled');
            })
        }
        .width('100%')
      } else {
        Text(`已记录处理结果：${statusLabel(result.status)}`)
          .fontSize(12)
          .fontColor(COLOR_MUTED)
          .width('100%')
      }
    }
    .width('100%')
    .padding(14)
    .backgroundColor(COLOR_CARD)
    .borderRadius(14)
    .border({ width: 1, color: result.status === 'pending' ? '#FDA29B' : COLOR_BORDER })
  }

  @Builder
  HistoryRow(result: TriageResult) {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Text(result.itemKey)
          .fontSize(15)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)
        this.LevelPill(result.level)
        this.StatusPill(result.status)
      }
      .width('100%')
      Text(result.summary)
        .fontSize(13)
        .fontColor(COLOR_TEXT)
        .width('100%')
      Text(`处理时间：${result.processedAt} · 证据：${result.evidenceMessageIds.join('、')}`)
        .fontSize(11)
        .fontColor(COLOR_MUTED)
        .width('100%')
    }
    .width('100%')
    .padding(12)
    .backgroundColor(COLOR_CARD)
    .borderRadius(12)
    .border({ width: 1, color: COLOR_BORDER })
  }

  @Builder
  HomePage() {
    Column() {
      Row({ space: 8 }) {
        Column({ space: 2 }) {
          Text('分级决策提醒助手')
            .fontSize(24)
            .fontWeight(FontWeight.Bold)
            .fontColor(COLOR_TEXT)
          Text('只把紧急、冲突和需拍板事项交给你')
            .fontSize(12)
            .fontColor(COLOR_MUTED)
        }
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Start)
        Text(this.modeText)
          .fontSize(11)
          .fontColor(COLOR_PRIMARY)
          .backgroundColor('#EEF4FF')
          .padding({ left: 8, right: 8, top: 5, bottom: 5 })
          .borderRadius(8)
      }
      .width('100%')
      .padding({ left: 16, right: 16, top: 14, bottom: 8 })

      Scroll() {
        Column({ space: 12 }) {
          Text(this.statusMessage)
            .fontSize(12)
            .fontColor(COLOR_MUTED)
            .width('100%')

          Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
            Column({ space: 4 }) {
              Text(this.summary.total.toString())
                .fontSize(24)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_PRIMARY)
              Text('消息总数')
                .fontSize(12)
                .fontColor(COLOR_MUTED)
            }
            .width('48%')
            .padding(12)
            .margin({ bottom: 8 })
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
            .alignItems(HorizontalAlign.Start)

            Column({ space: 4 }) {
              Text(this.summary.l0.toString())
                .fontSize(24)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_L0)
              Text('L0 静默归档')
                .fontSize(12)
                .fontColor(COLOR_MUTED)
            }
            .width('48%')
            .padding(12)
            .margin({ bottom: 8 })
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
            .alignItems(HorizontalAlign.Start)

            Column({ space: 4 }) {
              Text(this.summary.l1.toString())
                .fontSize(24)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_L1)
              Text('L1 自动归纳')
                .fontSize(12)
                .fontColor(COLOR_MUTED)
            }
            .width('48%')
            .padding(12)
            .margin({ bottom: 8 })
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
            .alignItems(HorizontalAlign.Start)

            Column({ space: 4 }) {
              Text(this.summary.l2.toString())
                .fontSize(24)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_L2)
              Text('L2 紧急/需拍板')
                .fontSize(12)
                .fontColor(COLOR_MUTED)
            }
            .width('48%')
            .padding(12)
            .margin({ bottom: 8 })
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
            .alignItems(HorizontalAlign.Start)
          }
          .width('100%')

          Row({ space: 10 }) {
            Column({ space: 3 }) {
              Text('待决策中心')
                .fontSize(15)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_TEXT)
              Text(`当前有 ${this.summary.pending} 条待拍板事项`)
                .fontSize(12)
                .fontColor(COLOR_MUTED)
            }
            .layoutWeight(1)
            .alignItems(HorizontalAlign.Start)
            Button('去处理')
              .fontSize(13)
              .onClick(() => {
                this.activeTab = 1;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor('#FFF4ED')
          .borderRadius(14)
          .border({ width: 1, color: '#F9DBAF' })

          Column({ space: 4 }) {
            Text(`系统通知：${this.notificationStatus}`)
              .fontSize(12)
              .fontColor(COLOR_MUTED)
              .width('100%')
            Text(`服务卡片：${this.cardStatus}`)
              .fontSize(12)
              .fontColor(COLOR_MUTED)
              .width('100%')
            Text(`本地存储：${this.storageStatus}`)
              .fontSize(12)
              .fontColor(COLOR_MUTED)
              .width('100%')
          }
          .width('100%')
          .padding(12)
          .backgroundColor('#F8FAFC')
          .borderRadius(12)
          .border({ width: 1, color: COLOR_BORDER })

          Column({ space: 8 }) {
            Text('Agent 自然语言指令')
              .fontSize(15)
              .fontWeight(FontWeight.Bold)
              .fontColor(COLOR_TEXT)
              .width('100%')
            TextArea({
              placeholder: '例如：按严格模式分诊，把时间变更和需要我拍板的事项列出来',
              text: this.agentCommand
            })
              .height(70)
              .fontSize(13)
              .maxLength(200)
              .onChange((value: string) => {
                this.agentCommand = value;
              })
            Row({ space: 8 }) {
              Button(this.isAgentRunning ? 'Agent 运行中...' : '调用 Agent 分诊')
                .fontSize(13)
                .layoutWeight(1)
                .enabled(!this.isAgentRunning)
                .onClick(() => {
                  this.runAgentAction();
                })
              Button('本地规则分诊')
                .fontSize(13)
                .backgroundColor('#E4E7EC')
                .fontColor('#344054')
                .onClick(() => {
                  this.runLocalTriageAction();
                })
            }
            .width('100%')
            if (this.agentWarning.length > 0) {
              Text(`提示：${this.agentWarning}`)
                .fontSize(12)
                .fontColor(COLOR_L2)
                .width('100%')
            }
            if (this.clarificationQuestion.length > 0) {
              Text(`Agent 追问：${this.clarificationQuestion}`)
                .fontSize(12)
                .fontColor('#B54708')
                .width('100%')
            }
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)
          .border({ width: 1, color: COLOR_BORDER })

          if (this.agentTrace.length > 0) {
            Column({ space: 6 }) {
              Text('Agent 执行轨迹')
                .fontSize(15)
                .fontWeight(FontWeight.Bold)
                .fontColor(COLOR_TEXT)
                .width('100%')
              ForEach(this.agentTrace, (step: AgentTraceStep) => {
                Row({ space: 8 }) {
                  Text(step.name)
                    .fontSize(12)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(step.status === 'blocked' ? COLOR_L2 : COLOR_TEXT)
                    .width(112)
                  Text(step.status === 'ok' ? '完成' : step.status === 'blocked' ? '已拦截' : '跳过')
                    .fontSize(11)
                    .fontColor(step.status === 'blocked' ? COLOR_L2 : COLOR_L1)
                    .width(48)
                  Text(step.detail)
                    .fontSize(11)
                    .fontColor(COLOR_MUTED)
                    .layoutWeight(1)
                }
                .width('100%')
              }, (step: AgentTraceStep) => step.name)
            }
            .width('100%')
            .padding(14)
            .backgroundColor('#F8FAFC')
            .borderRadius(14)
            .border({ width: 1, color: COLOR_BORDER })
          }

          Row({ space: 8 }) {
            Button(this.isLoading ? '加载中...' : '加载内置样例')
              .fontSize(13)
              .layoutWeight(1)
              .enabled(!this.isLoading)
              .onClick(() => {
                this.loadSampleBatch();
              })
            Button('粘贴导入')
              .fontSize(13)
              .backgroundColor(this.importMode === 'text' ? COLOR_PRIMARY : '#E4E7EC')
              .fontColor(this.importMode === 'text' ? '#FFFFFF' : '#344054')
              .layoutWeight(1)
              .onClick(() => {
                this.importMode = this.importMode === 'text' ? '' : 'text';
              })
            Button('JSON 导入')
              .fontSize(13)
              .backgroundColor(this.importMode === 'json' ? COLOR_PRIMARY : '#E4E7EC')
              .fontColor(this.importMode === 'json' ? '#FFFFFF' : '#344054')
              .layoutWeight(1)
              .onClick(() => {
                this.importMode = this.importMode === 'json' ? '' : 'json';
              })
          }
          .width('100%')

          if (this.importMode === 'text') {
            Column({ space: 8 }) {
              Text('粘贴消息（每行一条）')
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .width('100%')
              TextArea({
                placeholder: '例如：实验报告：周四 23:59 前提交\n收到，谢谢',
                text: this.inputText
              })
                .height(100)
                .fontSize(13)
                .maxLength(20000)
                .onChange((value: string) => {
                  this.inputText = value;
                })
              Row({ space: 8 }) {
                Button('解析并分诊')
                  .fontSize(13)
                  .layoutWeight(1)
                  .onClick(() => {
                    this.handlePasteImport();
                  })
                Button('取消')
                  .fontSize(13)
                  .backgroundColor('#F2F4F7')
                  .fontColor('#344054')
                  .onClick(() => {
                    this.importMode = '';
                  })
              }
              .width('100%')
            }
            .width('100%')
            .padding(12)
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
          }

          if (this.importMode === 'json') {
            Column({ space: 8 }) {
              Text('粘贴消息数组或样例批次 JSON')
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .width('100%')
              TextArea({
                placeholder: '[{"id":"m1","source":"群","sender":"同学","sentAt":"2026-12-16T09:00:00+08:00","content":"今天 18:00 前提交","itemKey":"提交"}]',
                text: this.jsonText
              })
                .height(110)
                .fontSize(12)
                .maxLength(50000)
                .onChange((value: string) => {
                  this.jsonText = value;
                })
              Row({ space: 8 }) {
                Button('校验并导入')
                  .fontSize(13)
                  .layoutWeight(1)
                  .onClick(() => {
                    this.handleJsonImport();
                  })
                Button('取消')
                  .fontSize(13)
                  .backgroundColor('#F2F4F7')
                  .fontColor('#344054')
                  .onClick(() => {
                    this.importMode = '';
                  })
              }
              .width('100%')
            }
            .width('100%')
            .padding(12)
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
          }

          Row({ space: 8 }) {
            this.FilterButton('全部', 'ALL')
            this.FilterButton('L0', 'L0')
            this.FilterButton('L1', 'L1')
            this.FilterButton('L2', 'L2')
          }
          .width('100%')

          if (this.filteredResults().length === 0) {
            Column({ space: 8 }) {
              Text('暂无分诊结果')
                .fontSize(16)
                .fontWeight(FontWeight.Medium)
              Text('请加载内置样例、粘贴文本或导入 JSON')
                .fontSize(13)
                .fontColor(COLOR_MUTED)
            }
            .width('100%')
            .padding(28)
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
          } else {
            ForEach(this.filteredResults(), (result: TriageResult) => {
              this.ResultCard(result)
            }, (result: TriageResult) => {
              return `${result.messageId}|${result.level}|${result.status}|${result.triggerReason}|${result.summary}`;
            })
          }
        }
        .width('100%')
        .padding({ left: 16, right: 16, bottom: 20 })
      }
      .layoutWeight(1)
      .scrollBar(BarState.Off)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(COLOR_BACKGROUND)
  }

  @Builder
  PendingPage() {
    Column() {
      Column({ space: 3 }) {
        Text('待决策中心')
          .fontSize(24)
          .fontWeight(FontWeight.Bold)
          .fontColor(COLOR_TEXT)
        Text(`当前待拍板 ${this.summary.pending} 条 · L2 共 ${this.summary.l2} 条`)
          .fontSize(13)
          .fontColor(COLOR_MUTED)
      }
      .width('100%')
      .padding({ left: 16, right: 16, top: 14, bottom: 10 })
      .alignItems(HorizontalAlign.Start)

      Scroll() {
        Column({ space: 12 }) {
          if (this.l2Results().length === 0) {
            Column({ space: 8 }) {
              Text('当前没有紧急或需拍板事项')
                .fontSize(16)
                .fontWeight(FontWeight.Medium)
              Text('L0 与 L1 已自动处理')
                .fontSize(13)
                .fontColor(COLOR_MUTED)
            }
            .width('100%')
            .padding(28)
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
          } else {
            ForEach(this.l2Results(), (result: TriageResult) => {
              this.PendingCard(result)
            }, (result: TriageResult) => {
              return `${result.messageId}|${result.status}|${result.triggerReason}|${result.summary}`;
            })
          }
        }
        .width('100%')
        .padding({ left: 16, right: 16, bottom: 20 })
      }
      .layoutWeight(1)
      .scrollBar(BarState.Off)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(COLOR_BACKGROUND)
  }

  @Builder
  RulesPage() {
    Column() {
      Column({ space: 3 }) {
        Text('规则与自动化档位')
          .fontSize(24)
          .fontWeight(FontWeight.Bold)
          .fontColor(COLOR_TEXT)
        Text('修改后保存，将立即重新分诊当前消息')
          .fontSize(13)
          .fontColor(COLOR_MUTED)
      }
      .width('100%')
      .padding({ left: 16, right: 16, top: 14, bottom: 10 })
      .alignItems(HorizontalAlign.Start)

      Scroll() {
        Column({ space: 12 }) {
          Column({ space: 6 }) {
            Text('截止临近阈值（小时，1–168）')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .width('100%')
            TextInput({ placeholder: '24', text: this.thresholdDraft })
              .type(InputType.Number)
              .onChange((value: string) => {
                this.thresholdDraft = value;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 8 }) {
            Text('LLM 配置（OpenAI 兼容）')
              .fontSize(15)
              .fontWeight(FontWeight.Bold)
              .fontColor(COLOR_TEXT)
              .width('100%')
            Text('Endpoint 必须是 HTTPS 地址')
              .fontSize(11)
              .fontColor(COLOR_MUTED)
              .width('100%')
            TextInput({ placeholder: 'https://api.example.com/v1/chat/completions', text: this.llmEndpoint })
              .fontSize(12)
              .onChange((value: string) => {
                this.llmEndpoint = value;
              })
            TextInput({ placeholder: '模型名称，例如 deepseek-chat', text: this.llmModel })
              .fontSize(12)
              .onChange((value: string) => {
                this.llmModel = value;
              })
            TextInput({ placeholder: 'API Key（仅保留在当前运行内存）', text: this.llmApiKey })
              .type(InputType.Password)
              .fontSize(12)
              .onChange((value: string) => {
                this.llmApiKey = value;
              })
            Text('不填写 API Key 时，调用 Agent 会自动降级到本地规则。API Key 不写入日志和源码。')
              .fontSize(11)
              .fontColor(COLOR_MUTED)
              .width('100%')
            Button('保存模型端点与模型名')
              .fontSize(13)
              .backgroundColor('#F2F4F7')
              .fontColor('#344054')
              .onClick(() => {
                this.saveModelConfig();
              })
            Text(this.storageStatus)
              .fontSize(11)
              .fontColor(COLOR_MUTED)
              .width('100%')
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 10 }) {
            Row() {
              Column({ space: 2 }) {
                Text('严格模式')
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                Text('在设定阈值基础上再提前 24 小时进入 L2')
                  .fontSize(11)
                  .fontColor(COLOR_MUTED)
              }
              .layoutWeight(1)
              .alignItems(HorizontalAlign.Start)
              Toggle({ type: ToggleType.Switch, isOn: this.strictModeDraft })
                .onChange((isOn: boolean) => {
                  this.strictModeDraft = isOn;
                })
            }
            .width('100%')

            Row() {
              Column({ space: 2 }) {
                Text('启用冲突检测')
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                Text('同一事项时间或地点变化时升级为 L2')
                  .fontSize(11)
                  .fontColor(COLOR_MUTED)
              }
              .layoutWeight(1)
              .alignItems(HorizontalAlign.Start)
              Toggle({ type: ToggleType.Switch, isOn: this.conflictEnabledDraft })
                .onChange((isOn: boolean) => {
                  this.conflictEnabledDraft = isOn;
                })
            }
            .width('100%')

            Row() {
              Column({ space: 2 }) {
                Text('强制本地降级模式')
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                Text('跳过 Agent 调用，始终使用本地规则')
                  .fontSize(11)
                  .fontColor(COLOR_MUTED)
              }
              .layoutWeight(1)
              .alignItems(HorizontalAlign.Start)
              Toggle({ type: ToggleType.Switch, isOn: this.fallbackOnlyDraft })
                .onChange((isOn: boolean) => {
                  this.fallbackOnlyDraft = isOn;
                })
            }
            .width('100%')
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 6 }) {
            Text('紧急关键词（逗号或换行分隔）')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .width('100%')
            TextArea({ placeholder: '紧急，立即，马上', text: this.urgentDraft })
              .height(70)
              .fontSize(13)
              .onChange((value: string) => {
                this.urgentDraft = value;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 6 }) {
            Text('需拍板关键词（逗号或换行分隔）')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .width('100%')
            TextArea({ placeholder: '请确认，是否同意，请回复', text: this.decisionDraft })
              .height(70)
              .fontSize(13)
              .onChange((value: string) => {
                this.decisionDraft = value;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 6 }) {
            Text('低价值/噪音关键词（逗号或换行分隔）')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .width('100%')
            TextArea({ placeholder: '收到，谢谢，闲聊', text: this.noiseDraft })
              .height(70)
              .fontSize(13)
              .onChange((value: string) => {
                this.noiseDraft = value;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Column({ space: 6 }) {
            Text('自动归纳关键词（逗号或换行分隔）')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .width('100%')
            TextArea({ placeholder: '纪要，答疑，报名表', text: this.summaryDraft })
              .height(70)
              .fontSize(13)
              .onChange((value: string) => {
                this.summaryDraft = value;
              })
          }
          .width('100%')
          .padding(14)
          .backgroundColor(COLOR_CARD)
          .borderRadius(14)

          Row({ space: 10 }) {
            Button('保存并重新分诊')
              .fontSize(14)
              .layoutWeight(1)
              .onClick(() => {
                this.saveRules();
              })
            Button('恢复默认')
              .fontSize(14)
              .backgroundColor('#F2F4F7')
              .fontColor('#344054')
              .onClick(() => {
                this.resetRules();
              })
          }
          .width('100%')
        }
        .width('100%')
        .padding({ left: 16, right: 16, bottom: 20 })
      }
      .layoutWeight(1)
      .scrollBar(BarState.Off)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(COLOR_BACKGROUND)
  }

  @Builder
  HistoryPage() {
    Column() {
      Column({ space: 3 }) {
        Text('历史记录')
          .fontSize(24)
          .fontWeight(FontWeight.Bold)
          .fontColor(COLOR_TEXT)
        Text(`本次分诊 ${this.summary.total} 条 · ${this.modeText}`)
          .fontSize(13)
          .fontColor(COLOR_MUTED)
      }
      .width('100%')
      .padding({ left: 16, right: 16, top: 14, bottom: 10 })
      .alignItems(HorizontalAlign.Start)

      Scroll() {
        Column({ space: 12 }) {
          if (this.results.length === 0) {
            Column({ space: 8 }) {
              Text('暂无历史分诊记录')
                .fontSize(16)
                .fontWeight(FontWeight.Medium)
              Text('完成一次分诊后，结果会显示在这里')
                .fontSize(13)
                .fontColor(COLOR_MUTED)
            }
            .width('100%')
            .padding(28)
            .backgroundColor(COLOR_CARD)
            .borderRadius(14)
          } else {
            ForEach(this.results, (result: TriageResult) => {
              this.HistoryRow(result)
            }, (result: TriageResult) => {
              return `${result.messageId}|${result.level}|${result.status}|${result.triggerReason}|${result.summary}`;
            })
          }
        }
        .width('100%')
        .padding({ left: 16, right: 16, bottom: 20 })
      }
      .layoutWeight(1)
      .scrollBar(BarState.Off)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(COLOR_BACKGROUND)
  }

  build() {
    Tabs({ barPosition: BarPosition.End, index: this.activeTab }) {
      TabContent() {
        this.HomePage()
      }
      .tabBar(this.TabBuilder('分诊', 0))

      TabContent() {
        this.PendingPage()
      }
      .tabBar(this.TabBuilder('待决策', 1))

      TabContent() {
        this.RulesPage()
      }
      .tabBar(this.TabBuilder('规则', 2))

      TabContent() {
        this.HistoryPage()
      }
      .tabBar(this.TabBuilder('历史', 3))
    }
    .barHeight(64)
    .backgroundColor(COLOR_BACKGROUND)
    .onChange((index: number) => {
      this.activeTab = index;
    })
  }
}
