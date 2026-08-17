/**
 * brain-orchestrator.mjs — 全自动大脑-手脚闭环编排器 (Cordis-conformant).
 *
 * 强制时序 (先大脑后手脚):
 *   1. 用户消息到达 → agent/pre-step 扣留本轮 (空 enter 决策, 无模型调用):
 *      hands 不执行用户原始消息; 消息写入会话(chat 显示 + BrainView "发给大脑"),
 *      其余注入消息回队。
 *   2. agent idle → 大脑(官方 API 零注入, we_need 原生) → 指令。
 *   3. 指令 → agent.send('next-step', wake) → hands 执行 (工具调用)。
 *   4. 回合结束 → 汇总报告 → 大脑 (idle 驱动)。
 *   5. 长任务步进审查: hands 单回合连跑 N 步不 idle 时, agent/pre-step 计数,
 *      每 reviewEverySteps 步扣留本轮 (reject 决策) → 报告 → 大脑介入 → 下一指令
 *      (工具结果上下文回队, 指令到达后继续)。
 *   6. 大脑 [DONE] 或 maxRounds → 闭环结束。
 *
 * 大脑会话持久化在 $DSH_HOME/storages/brain-orchestrator/<sessionId>.jsonl
 * (NDJSON, 每条一行), 每个会话独立大脑上下文, 跨轮延续(深度累积), 超限折叠
 * 早期轮次 (maxBrainMessages)。
 *
 * 注入语义 (对真实 agent-loop 语义):
 *  - 扣留: agent/pre-step 瀑布流里返回 { kind:'enter', messages: [] } (首步)
 *    或 { kind:'reject' } (中途步) — claim 已发生, 被扣消息经
 *    inbox.prepend 回队 (用户消息除外, 它只去大脑)。
 *  - 显示: 大脑进度/结果 session.append('user/message', …, {surfaceOp:'append'}),
 *    进会话不唤醒 (BrainView 渲染)。
 *  - 执行: 指令 agent.send(msg, 'next-step', true) — next-step 边界 + 唤醒。
 *  - 凭证: ctx.credentials.resolve (env > .credentials.yaml > .env 分层)。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export const name = 'brain-orchestrator'

/** sessions/credentials/agents 是宿主服务, 由 host composition 提供, 只消费不发布. */
export const inject = ['sessions', 'credentials', 'agents']

export const Config = z.object({
  brainModel: z.string().default('deepseek-v4-pro'),
  brainApiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  brainBaseUrl: z.string().default('https://api.deepseek.com'),
  reasoningEffort: z.string().default(''),
  /** 最大指令轮数; 0 = 无限 (由大脑 [DONE] 终止). */
  maxRounds: z.number().step(1).min(0).default(10),
  reportBudgetChars: z.number().step(1).min(500).default(8000),
  stopMarker: z.string().default('[DONE]'),
  enabled: z.boolean().default(true),
  showBrainProgress: z.boolean().default(true),
  /**
   * 大脑 system 提示词 (每轮 messages 头部注入)。默认空 = 零注入;
   * brain-hands 配置层给的是"行动压力"模板 (探索充分就落地修改)。
   */
  brainSystemPrompt: z.string().default(''),
  /** 大脑单次调用超时(ms). */
  brainTimeoutMs: z.number().step(1).min(1000).default(600000),
  /** 大脑历史保留的最大消息条数; 超出时折叠最早轮次为一条 thread 摘要. */
  maxBrainMessages: z.number().step(1).min(4).default(30),
  /** 折叠摘要的字符预算. */
  brainThreadFoldChars: z.number().step(1).min(200).default(2400),
  /** [brain:progress] 摘要字符数(完整指令另行注入 hands). */
  progressChars: z.number().step(1).min(50).default(500),
  /** 注入会话的大脑思维链字符预算 (0 = 不注入). */
  brainReasoningChars: z.number().step(1).min(0).default(24000),
  /**
   * BRAIN THREAD: 把大脑上一轮思维链摘要注入下轮 messages, 让大脑站在自己
   * 的 we_need 思考上继续, 不被报告的风格传染。0 = 关闭。
   */
  brainThreadChars: z.number().step(1).min(0).default(1500),
  /**
   * 探索预算: 大脑连续 N 轮只发探索指令(读/查/确认, 无修改动作)时,
   * 下一轮报告追加"探索已足够, 请下达修改指令"的压力提示。0 = 关闭。
   */
  exploreMaxStreak: z.number().step(1).min(0).default(3),
  /**
   * 指令格式提示: 每轮大脑 messages 的用户消息末尾追加的固定引导 —
   * 防止大脑模仿 hands 的工具格式输出 DSML/XML。空 = 不追加。
   */
  directiveFormatHint: z.string().default('用自然语言给 hands 下达执行指令。禁止输出工具调用、XML/DSML 标记、代码块格式。'),
  /** 检测到 DSML/XML 工具格式输出时的重试次数 (0 = 不重试). */
  brainDsmlRetries: z.number().step(1).min(0).default(1),
  /** 大脑连续 N 轮表达困惑(看不到结果/等待输入)后, 报告注入身份澄清提示. 0 = 关闭. */
  confusionMaxStreak: z.number().step(1).min(0).default(2),
  /**
   * 长任务步进审查: hands 同一回合内每跑完这么多步(工具调用步)就扣留一次、
   * 让大脑审查进展并给出下一指令。0 = 关闭步进审查(仅回合边界驱动)。
   */
  reviewEverySteps: z.number().step(1).min(0).default(12),
})

/** 会话级状态机. */
function makeState() {
  return {
    phase: 'idle',          // idle | awaiting-brain | awaiting-execution | done
    rounds: 0,              // 已注入的指令轮数
    stepsSinceReview: 0,    // 距上次大脑审查经过的步数 (pre-step 计数)
    firstPrompt: '',        // 用户原始消息
    brainHistory: [],       // 大脑会话 [{ role, content }] (内存 + 持久化)
    lastReport: '',         // 大脑下一轮的输入(首轮=用户消息, 之后=执行摘要)
    reportSeq: -1,          // 报告边界(排除): seq <= reportSeq 的事件已上报过
    busy: null,             // 串行化 async 推进链 (防重入)
    modifyCount: 0,         // 全循环已落盘的文件修改次数 (行动压力指标)
    passCount: 0,           // 全循环检测到的测试通过数
    failures: 0,            // 全循环检测到的测试/命令失败计数
    exploreStreak: 0,       // 连续探索型指令轮数 (探索预算)
    explorePressure: false, // 探索预算耗尽: 下一份报告追加修改指令压力
    confusionStreak: 0,     // 大脑连续困惑轮数 (身份澄清兜底)
    confusionPressure: false, // 困惑兜底触发: 下一份报告注入身份澄清
  }
}

/** 大脑 API key: 复用 dsh 凭证服务 (env > $DSH_HOME/.credentials.yaml > .env 分层). */
async function brainKey(ctx, envName) {
  try {
    const resolved = await ctx.credentials.resolve(envName)
    return resolved?.value ?? ''
  } catch {
    return ''
  }
}

/**
 * BRAIN THREAD: 把大脑上一轮思维链 + 指令压成一段摘要, 作为历史里的
 * 用户消息注入下轮 messages — 大脑站在自己的思考上继续, 不被报告风格传染。
 */
function makeBrainThread(reasoning, content, budget) {
  if (budget <= 0) return ''
  const r = headTail(reasoning, Math.floor(budget * 0.8))
  const c = String(content ?? '').replace(/\s+/g, ' ').trim().slice(0, Math.floor(budget * 0.2))
  const parts = []
  if (r) parts.push(`思维链: ${r}`)
  if (c) parts.push(`上一指令: ${c}`)
  if (parts.length === 0) return ''
  return `[brain-thread] 大脑上一轮思考(延续自己的视角): ${parts.join(' | ')}`
}

/** 探索型指令判定: 只读/查/确认, 无修改动作 → 探索; 否则视为行动指令. */
function looksExploratory(content) {
  const text = String(content ?? '')
  const explore = /(read|glob|grep|查看|检查|探索|确认|confirm|verify|inspect|search|看一?下|look|understand)/i
  const action = /(write|edit|fix|implement|modify|update|create|修复|修改|实现|写入|编写|改|加|删除|替换|完成|run the tests? and fix|str_replace)/i
  return explore.test(text) && !action.test(text)
}

/** DSML/XML 工具格式输出判定 (大脑模仿 hands 报告的输出形态). */
function looksDsml(content) {
  return /<\s*(?:DSML|dsml)|<tool\b|<\/?[a-z_][a-z0-9_]*(\s+[a-z_][a-z0-9_-]*="[^"]*")+\s*\/?>/i.test(String(content ?? ''))
}

/** 困惑判定: 大脑说"看不到结果/等待用户输入/界面没显示"等盲飞信号. */
function looksConfused(content) {
  const text = String(content ?? '')
  if (text.length > 800) return false
  return /(看不到|没看到|没有看到|无法看到)[^。\n]{0,40}(结果|输出|工具结果)|tool results?\s*(?:are|is)?\s*(?:blank|not shown|hidden|missing)|(?:i (?:don't|cannot|can't|do not) see)|waiting for (?:user|your|你)|maybe the interface|transcript (?:may|does) not show|haven'?t started|did not start|等待用户|没有.*(?:结果|输入|显示)|no results? (?:shown|provided)/i.test(text)
}

/** 撤下最近一次大脑回复 ([brain-thread] 摘要 + assistant 消息), 供纠正重试. */
function popLastReply(state) {
  while (state.brainHistory.length > 0
    && /^\[brain-thread\]/.test(String(state.brainHistory.at(-1)?.content ?? ''))) {
    state.brainHistory.pop()
  }
  while (state.brainHistory.length > 0 && state.brainHistory.at(-1)?.role === 'assistant') {
    state.brainHistory.pop()
  }
}

/** 大脑调用: 官方 API 零注入 chat (可配 system 提示). signal = 维护任务信号 (用户停止即中止). */
async function brainCall(state, key, cfg, signal) {
  const reportText = state.lastReport || state.firstPrompt
  // 指令格式引导 (防 DSML): 每轮用户消息末尾固定追加自然语言要求.
  const userContent = cfg.directiveFormatHint
    ? `${reportText}\n\n[brain-orchestrator] ${cfg.directiveFormatHint}`
    : reportText
  const messages = [
    ...(cfg.brainSystemPrompt ? [{ role: 'system', content: cfg.brainSystemPrompt }] : []),
    ...state.brainHistory.slice(-cfg.maxBrainMessages),
    { role: 'user', content: userContent },
  ]
  const body = {
    model: cfg.brainModel,
    messages,
    ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
  }
  const deadline = AbortSignal.timeout(cfg.brainTimeoutMs)
  const resp = await fetch(`${cfg.brainBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
    signal: signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  })
  if (!resp.ok) {
    const text = await resp.text().catch(() => '')
    throw new Error(`brain API ${resp.status}: ${text.slice(0, 300)}`)
  }
  const data = await resp.json()
  const msg = data.choices?.[0]?.message
  const content = typeof msg?.content === 'string' ? msg.content : ''
  // 官方 API 的思维链字段是 reasoning_content (reasoner 系列模型返回;
  // chat 系列模型不返回 → 为空, 日志会显示 reasoning=0 便于诊断).
  const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content
    : typeof msg?.reasoning === 'string' ? msg.reasoning : ''
  // 大脑历史: 只保留 content (reasoning 不参与拼接, 见官方文档), 成功后才入账.
  state.brainHistory.push({ role: 'user', content: userContent })
  state.brainHistory.push({ role: 'assistant', content })
  // BRAIN THREAD: 上一轮思考摘要入历史, 下轮 messages 自动带上 (持久化随之).
  const thread = makeBrainThread(reasoning, content, cfg.brainThreadChars)
  if (thread) state.brainHistory.push({ role: 'user', content: thread })
  foldBrainHistory(state, cfg)
  return { content, reasoning }
}

/** 折叠大脑历史: 超过 maxBrainMessages 时, 把最早轮次压成一条 thread 摘要. */
function foldBrainHistory(state, cfg) {
  const { length } = state.brainHistory
  if (length <= cfg.maxBrainMessages) return
  // 折叠 head 条消息为一条, 使折叠后总长度恰好回到 maxBrainMessages (单趟, 无循环).
  const take = length - cfg.maxBrainMessages + 1
  const head = state.brainHistory.splice(0, take)
  const text = head
    .map((entry) => {
      const body = String(entry.content ?? '').replace(/\s+/g, ' ').trim()
      return `${entry.role}: ${body.slice(0, cfg.brainThreadFoldChars)}`
    })
    .join('\n')
  state.brainHistory.unshift({
    role: 'user',
    content: `[brain-thread] 早期轮次折叠摘要:\n${text.slice(0, cfg.brainThreadFoldChars)}`,
  })
}

/** 会落盘修改文件的工具 (用于变更计数; bash 内的修改无法识别, 保守不计). */
const MODIFY_TOOLS = new Set(['str_replace_editor', 'write', 'edit'])

/** 第一人称/主观表述 (let_me 传染源) — 报告净化时移除. */
const FIRST_PERSON_PATTERNS = [
  /\blet me\b/gi, /\bi will\b/gi, /\bi'll\b/gi, /\bi'm going to\b/gi, /\bi am going to\b/gi,
  /\bi need to\b/gi, /\bi can\b/gi, /\bwe need\b/gi, /\bwe'll\b/gi, /\bi should\b/gi,
  /让我/gi, /我来/gi, /我将/gi, /我要/gi, /我先/gi, /我会/gi, /我需要/gi, /我们/gi,
]

/** 中性化 hands 的表述: 去掉第一人称, 断掉风格传染源 (let_me/让我 → 中性). */
function neutralize(text) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  for (const pattern of FIRST_PERSON_PATTERNS) out = out.replace(pattern, '')
  return out.replace(/\s{2,}/g, ' ').trim()
}

/** 头尾压缩一段长文本 (保留开头结论 + 结尾结论). */
function headTail(text, budget) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (s.length <= budget) return s
  const head = s.slice(0, Math.floor(budget * 0.6))
  const tail = s.slice(-Math.floor(budget * 0.4))
  return `${head} … ${tail}`
}

/** 解析工具调用的原始 JSON 参数 (防御式). */
function parseToolArgs(raw) {
  if (typeof raw !== 'string') return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** 工具调用参数里的文件路径 (用于文件变更报告). */
function toolPathOf(toolName, args) {
  if (!args || typeof args !== 'object') return undefined
  const candidate = toolName === 'write' ? args.path
    : toolName === 'edit' ? (args.file_path ?? args.path)
    : toolName === 'str_replace_editor' ? args.path
    : undefined
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined
}

/**
 * 结构化执行报告 (治本: 不再输出工具调用流水)。
 * 大脑需要看到"结果语义"而不是"调用日志", 否则会盲飞 + 模仿工具格式:
 *
 *   [CHANGE STATUS]  files modified: N | tests: X passed / Y failed   (全循环累计)
 *   [FILE CHANGES]   本轮修改的文件 (路径 × 次数)
 *   [VERIFICATION]   本轮测试/命令通过与失败数 + 失败断言详情
 *   [ACTIVITY]       本轮工具名×次数 (无参数, 不给大脑模仿素材)
 *   [PROGRESS]       hands 的中性化结论 (≤3 条)
 *
 * 同时累积全循环指标 state.modifyCount / state.passCount / state.failures。
 */
function buildReport(session, state) {
  const calls = new Map() // callId -> { name, raw }
  for (const e of session.events) {
    if (e.type === 'tool/call') calls.set(e.data.callId, { name: e.data.name, raw: e.data.arguments })
  }
  const activity = new Map()
  const fileChanges = new Map()
  let pass = 0
  let fail = 0
  let errors = 0
  const failureDetails = []
  const assistantNotes = []
  for (const e of session.events) {
    if (e.seq <= state.reportSeq) continue
    if (e.type === 'tool/call') {
      activity.set(e.data.name, (activity.get(e.data.name) ?? 0) + 1)
      continue
    }
    if (e.type === 'tool/result') {
      const blocks = e.data.message?.content ?? []
      const text = blocks
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
      const isError = e.data.error !== undefined || blocks.some((b) => b?.isError === true)
      const callId = e.data.message?.source?.callId
      const call = typeof callId === 'string' ? calls.get(callId) : undefined
      if (!isError && call !== undefined && MODIFY_TOOLS.has(call.name)) {
        state.modifyCount += 1
        const path = toolPathOf(call.name, parseToolArgs(call.raw))
        if (path !== undefined) fileChanges.set(path, (fileChanges.get(path) ?? 0) + 1)
      }
      // 验证数字: "N passed / N failed / N errors" 求和; 单独的 FAILED 标记 +1.
      pass += [...text.matchAll(/(\d+)\s+passed/gi)].reduce((acc, m) => acc + Number(m[1]), 0)
      fail += [...text.matchAll(/(\d+)\s+failed/gi)].reduce((acc, m) => acc + Number(m[1]), 0)
      errors += [...text.matchAll(/(\d+)\s+errors?/gi)].reduce((acc, m) => acc + Number(m[1]), 0)
      if (/\bFAILED\b/.test(text)) fail += 1
      // 失败断言详情: 摘 FAILED/AssertionError/ERROR 行, 最多 6 条, 每条 ≤ 200 字符.
      for (const line of text.split('\n')) {
        if (!/(FAILED|FAIL:|AssertionError|ERROR:|Traceback)/.test(line)) continue
        const detail = line.trim().slice(0, 200)
        if (detail && !failureDetails.includes(detail)) failureDetails.push(detail)
        if (failureDetails.length >= 6) break
      }
      continue
    }
    if (e.type === 'assistant/message') {
      const text = (e.data.message?.content ?? [])
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
      const neutral = neutralize(text)
      if (neutral) assistantNotes.push(neutral.slice(0, 250))
    }
  }
  state.passCount += pass
  state.failures += fail + errors

  const lines = []
  lines.push(`[CHANGE STATUS] files modified: ${state.modifyCount} | tests: ${state.passCount} passed / ${state.failures} failed`)
  const paths = [...fileChanges.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
  if (paths.length > 0) {
    lines.push('[FILE CHANGES] (本轮)')
    for (const [path, count] of paths) lines.push(`- ${path} ×${count}`)
  } else {
    lines.push('[FILE CHANGES] (本轮) 无')
  }
  lines.push(`[VERIFICATION] (本轮) passed: ${pass} | failed: ${fail} | errors: ${errors}`)
  for (const detail of failureDetails) lines.push(`- ${detail}`)
  const activityLine = [...activity.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name}×${count}`)
    .join(', ')
  lines.push(`[ACTIVITY] (本轮) ${activityLine || '无工具调用'}`)
  if (assistantNotes.length > 0) {
    lines.push('[PROGRESS]')
    for (const note of assistantNotes.slice(-3)) lines.push(`- ${note}`)
  }
  return lines.join('\n')
}

/** 持久化目录: $DSH_HOME/storages/brain-orchestrator (os.homedir() 兜底, 不自己解析 HOME). */
function historyDir() {
  const home = process.env.DSH_HOME || `${homedir()}/.dsh`
  return `${home}/storages/brain-orchestrator`
}

export function apply(ctx, config) {
  if (!config.enabled) return
  const states = new Map()

  function stateFor(session) {
    let s = states.get(session)
    if (!s) {
      s = makeState()
      states.set(session, s)
    }
    return s
  }

  function historyPath(sessionId) {
    const dir = historyDir()
    try {
      mkdirSync(dir, { recursive: true })
    } catch { /* ignore */ }
    return `${dir}/${sessionId}.jsonl`
  }

  /** 持久化大脑会话 (NDJSON, 每条消息一行). */
  function persist(session, state) {
    try {
      const lines = state.brainHistory.map((entry) => JSON.stringify(entry)).join('\n')
      writeFileSync(historyPath(session.id), lines ? `${lines}\n` : '', 'utf-8')
    } catch (error) {
      ctx.logger.warn(`[brain-orchestrator] persist failed: ${String((error && error.message) || error)}`)
    }
  }

  /** 恢复大脑会话 (坏文件/坏行静默降级为空历史). */
  function restore(session, state) {
    try {
      const p = historyPath(session.id)
      if (!existsSync(p)) return
      const history = []
      for (const line of readFileSync(p, 'utf-8').split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const entry = JSON.parse(trimmed)
          if (entry && typeof entry === 'object' && typeof entry.role === 'string') history.push(entry)
        } catch { /* skip bad line */ }
      }
      if (history.length > 0) state.brainHistory = history
    } catch { /* ignore */ }
  }

  /**
   * 结构化大脑消息 (思维链兼容):
   *  [brain:reasoning] <思维链>      → 折叠显示 (BrainView 展开, 最新自动展开)
   *  [brain:progress]  <进度/摘要>   → 主视图进度行
   *  [brain:done]      <最终结果>    → 闭环完成
   * 直接写入会话 surface (客户端可见), 不唤醒 agent.
   */
  function brainMessage(agent, kind, text, reasoning) {
    const parts = []
    if (reasoning && reasoning.trim()) {
      const budget = config.brainReasoningChars
      const chain = reasoning.trim()
      parts.push(`[brain:reasoning] ${budget > 0 ? chain.slice(0, budget) : chain}`)
    }
    parts.push(`[brain:${kind}] ${text}`)
    try {
      agent.session.append('user/message', createUserMessage({
        content: [{ type: 'text', text: parts.join('\n\n') }],
        source: { kind: 'brain-orchestrator', brainKind: kind },
      }), { surfaceOp: 'append' })
    } catch (error) {
      ctx.logger.warn(`[brain-orchestrator] brainMessage failed: ${String((error && error.message) || error)}`)
    }
  }

  /** 把大脑指令注入 agent loop (next-step 边界 + 唤醒). */
  function injectDirective(agent, directive) {
    try {
      const text = `[brain:directive] ${directive}

执行完成后：用一句话总结结果并停止。不要继续其他工作（不要额外修改代码、探索或优化）。如指令有歧义或信息缺失，在总结中说明，不要自行猜测执行。等待大脑的下一步指令。`
      agent.send(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'brain-orchestrator', brainKind: 'directive' },
      }), 'next-step', true)
      return true
    } catch (error) {
      ctx.logger.warn(`[brain-orchestrator] directive injection failed: ${String((error && error.message) || error)}`)
      return false
    }
  }

  /** 把被扣留回合的认领消息按原序放回 next-step (claim 已把它们移出 inbox). */
  function requeue(agent, messages) {
    for (const m of [...messages].reverse()) {
      if (!m || typeof m !== 'object') continue
      try {
        agent.inbox.prepend('next-step', m)
      } catch (error) {
        ctx.logger.warn(`[brain-orchestrator] requeue failed: ${String((error && error.message) || error)}`)
      }
    }
  }

  /** 结束闭环: 呈现结果(含最终思维链)、清掉遗留的 next-step 上下文并持久化. */
  function finish(session, state, agent, text, reasoning) {
    state.phase = 'done'
    brainMessage(agent, 'done', text, reasoning)
    try {
      // 审查扣留回队的旧工具结果上下文: 任务已结束, 清掉以免污染下一轮.
      agent.inbox.splice('next-step', 0, agent.inbox.nextStep.length, [])
    } catch { /* ignore */ }
    persist(session, state)
  }

  /** 构建下一份大脑报告 (含行动压力 + 困惑兜底提示). */
  function nextReport(session, state) {
    const report = buildReport(session, state)
    let text = report || '(no new execution events this round)'
    if (state.explorePressure) {
      state.explorePressure = false
      text = [
        text,
        '',
        `[brain-orchestrator] 探索已足够: 连续 ${config.exploreMaxStreak} 轮只有探索动作, 而工作区修改数为 ${state.modifyCount}。`,
        '请立即下达具体修改指令并开始落地实现, 不要再探索、不要再确认。',
      ].join('\n')
    }
    if (state.confusionPressure) {
      state.confusionPressure = false
      text = [
        text,
        '',
        '[brain-orchestrator] 身份澄清: 你是规划大脑, 不执行任何工具, 也不需要看到工具界面。',
        'hands 已经执行完毕, 上面的结构化报告(变更/验证/活动/进展)就是执行结果。请直接基于报告用自然语言下达下一指令, 或回复 [DONE]。',
      ].join('\n')
    }
    return text
  }

  /**
   * 单次推进: 在 agent idle 时按状态机前进一步。
   *  - awaiting-execution → 构建报告 → awaiting-brain (继续往下走, 直接调大脑)
   *  - awaiting-brain     → 大脑决策 → [DONE] 收尾 | 注入下一条指令
   */
  async function advance(agent, session, state) {
    if (state.phase === 'awaiting-execution') {
      if (config.maxRounds > 0 && state.rounds >= config.maxRounds) {
        finish(session, state, agent, `[brain-orchestrator] maxRounds (${config.maxRounds}) reached — loop stopped.`)
        return
      }
      state.lastReport = nextReport(session, state)
      state.reportSeq = session.seq
      state.phase = 'awaiting-brain'
    }

    if (state.phase !== 'awaiting-brain') return

    const key = await brainKey(ctx, config.brainApiKeyEnv)
    if (!key) {
      finish(session, state, agent, `[brain-orchestrator] no brain API key (${config.brainApiKeyEnv}) — loop stopped.`)
      return
    }

    // 大脑调用跑在 agent 的维护任务里: 用户点停止 → agent.cancel 中止维护
    // 信号 → 大脑 fetch 被中止 → 不再注入指令 (真正的"停大脑")。
    // 指令注入的唤醒在维护阶段被 latch, 维护结束自动开下一回合。
    if (agent.status !== 'idle') return // 竞争工作已接管 agent: 下个 idle 再推进
    let maintenanceSignal
    try {
      await agent.runMaintenance(async (signal) => {
        maintenanceSignal = signal
        let content = ''
        let reasoning = ''
        // DSML/工具格式防护: 检测到标记格式输出 → 撤下上一回复, 追加纠正后重试.
        for (let attempt = 0; attempt <= config.brainDsmlRetries; attempt += 1) {
          const reply = await brainCall(state, key, config, signal)
          content = reply.content
          reasoning = reply.reasoning
          if (!looksDsml(content) || attempt >= config.brainDsmlRetries) break
          ctx.logger.warn(`[brain-orchestrator] DSML output detected, retrying (${attempt + 1}/${config.brainDsmlRetries})`)
          popLastReply(state)
          state.brainHistory.push({
            role: 'user',
            content: '[brain-orchestrator] 上一轮回复用了工具调用/XML 格式 — 那不是给你用的接口。请直接用自然语言重新输出执行指令。',
          })
        }
        // 困惑防护: 大脑说"看不到结果/等用户输入" → 身份澄清后重试一次.
        if (looksConfused(content)) {
          ctx.logger.warn('[brain-orchestrator] confused reply detected, clarifying and retrying once')
          popLastReply(state)
          state.brainHistory.push({
            role: 'user',
            content: '[brain-orchestrator] 身份澄清: 你是规划大脑, 不执行任何工具。hands 已经执行完毕, 上面的结构化报告(变更/验证/活动/进展)就是执行结果。请直接基于报告用自然语言下达下一指令, 或回复 [DONE]。',
          })
          const reply = await brainCall(state, key, config, signal)
          content = reply.content
          reasoning = reply.reasoning
        }
        ctx.logger.info(
          `[brain-orchestrator] round ${state.rounds + 1} brain reply: content=${content.length}c reasoning=${reasoning.length}c: ${content.slice(0, 120).replace(/\n/g, ' ')}`,
        )

        if (content.includes(config.stopMarker)) {
          const result = content.replace(config.stopMarker, '').trim()
          finish(session, state, agent, result || '[done]', reasoning)
          return
        }

        state.rounds += 1
        // 探索预算: 连续探索型指令达到阈值 → 下一份报告追加"请下达修改指令".
        if (config.exploreMaxStreak > 0) {
          if (looksExploratory(content)) {
            state.exploreStreak += 1
            if (state.exploreStreak >= config.exploreMaxStreak) state.explorePressure = true
          } else {
            state.exploreStreak = 0
          }
        }
        // 困惑兜底: 重试后仍困惑 N 轮 → 下一份报告注入身份澄清, 打断循环.
        if (config.confusionMaxStreak > 0) {
          if (looksConfused(content)) {
            state.confusionStreak += 1
            if (state.confusionStreak >= config.confusionMaxStreak) state.confusionPressure = true
          } else {
            state.confusionStreak = 0
          }
        }
        if (config.showBrainProgress) {
          brainMessage(agent, 'progress', content.slice(0, config.progressChars), reasoning)
        }
        if (!injectDirective(agent, content)) {
          finish(session, state, agent, '[brain-orchestrator] could not inject the brain directive — loop stopped.')
        } else {
          state.phase = 'awaiting-execution'
        }
      })
    } catch (error) {
      if (maintenanceSignal?.aborted || error?.name === 'AbortError') {
        // 用户点了停止: 大脑被中止, 复位闭环, 等下一轮消息.
        ctx.logger.info('[brain-orchestrator] brain call aborted by user — loop reset')
        state.phase = 'idle'
        state.stepsSinceReview = 0
        try {
          // 审查扣留时回队的旧工具结果上下文一并清掉, 不污染下一任务.
          agent.inbox.splice('next-step', 0, agent.inbox.nextStep.length, [])
        } catch { /* ignore */ }
        try {
          brainMessage(agent, 'progress', 'Stopped by user. Waiting for the next message.')
        } catch { /* ignore */ }
        persist(session, state)
        return
      }
      throw error
    }
  }

  /** idle 触发 → busy 链串行推进 (链中忽略重复 idle, 防止双重大脑调用). */
  function enqueue(agent, session, state) {
    if (state.busy !== null) return
    const run = advance(agent, session, state)
      .catch((error) => {
        ctx.logger.warn(`[brain-orchestrator] round failed: ${String((error && error.message) || error)}`)
        try {
          state.phase = 'done'
          brainMessage(agent, 'done', `[brain-orchestrator] loop stopped: ${String((error && error.message) || error)}`)
          persist(session, state)
        } catch { /* ignore */ }
      })
      .finally(() => {
        state.busy = null
      })
    state.busy = run
  }

  /**
   * 主介入点: agent/pre-step (step 边界) — "先大脑后手脚" + "长任务步进审查"。
   * claim 在瀑布流之前发生, payload 里就是本步认领的消息; 扣留时把它们
   * (除用户消息外)回队, 大脑指令到达后 hands 继续。
   */
  ctx.on('agent/pre-step', async ({ agent, messages: _claimed, turn, step }, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    if (agent === undefined) return decision
    const session = agent.session
    if (session === undefined) return decision
    // 子代理会话不受编排 (其提示词来自父级, 不是人类消息).
    if ((session.header?.delegationDepth ?? 0) > 0) return decision

    const state = stateFor(session)
    const batch = Array.isArray(decision.messages) ? decision.messages : []
    const userMessages = batch.filter((m) => m?.source?.kind === 'user')

    // ── 首轮扣留: 用户消息只进大脑, hands 不执行 ──────────────────────────
    // phase 'done' 视为新一轮起点: 闭环结束后再发消息, 重新走大脑优先流程.
    if ((state.phase === 'idle' || state.phase === 'done') && userMessages.length > 0) {
      const text = userMessages
        .map((m) => (m.content ?? [])
          .filter((b) => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join(''))
        .join('\n')
      state.phase = 'awaiting-brain'
      state.rounds = 0
      state.stepsSinceReview = 0
      state.modifyCount = 0
      state.passCount = 0
      state.failures = 0
      state.exploreStreak = 0
      state.explorePressure = false
      state.confusionStreak = 0
      state.confusionPressure = false
      state.firstPrompt = text || '(empty message)'
      state.lastReport = state.firstPrompt
      restore(session, state)
      // 用户消息入会话 (chat 显示 + BrainView "发给大脑"), 不入 hands 执行流.
      for (const m of batch) {
        if (m?.source?.kind !== 'user') continue
        try {
          const ev = session.append('user/message', m, { surfaceOp: 'append' })
          state.reportSeq = ev.seq
        } catch (error) {
          ctx.logger.warn(`[brain-orchestrator] user message admission failed: ${String((error && error.message) || error)}`)
        }
      }
      // 其余注入 (gateway 指南/运行时上下文等) 回队, 随第一条指令到达 hands.
      requeue(agent, batch.filter((m) => m?.source?.kind !== 'user'))
      // 空 enter 决策: 首步直接结束回合, 不调用模型 (idle 触发大脑).
      return { kind: 'enter', messages: [] }
    }

    // ── 步进审查: 长任务每 reviewEverySteps 步扣留一次, 让大脑介入 ─────────
    if (state.phase === 'awaiting-execution' && config.reviewEverySteps > 0) {
      state.stepsSinceReview += 1
      if (state.stepsSinceReview >= config.reviewEverySteps) {
        state.stepsSinceReview = 0
        if (config.maxRounds > 0 && state.rounds >= config.maxRounds) return decision // 轮数耗尽, 放行收尾
        state.lastReport = nextReport(session, state)
        state.reportSeq = session.seq
        state.phase = 'awaiting-brain'
        requeue(agent, batch)
        ctx.logger.info(`[brain-orchestrator] step review hold at turn ${turn} step ${step} (round ${state.rounds + 1})`)
        return { kind: 'reject' } // 中途步: 拒绝结束回合, 不调用模型 (idle 触发大脑)
      }
    }

    return decision
  }, { prepend: true })

  // ── 兜底: 未经 pre-step 扣留路径的用户消息事件 (防漏, 幂等) + 停止复位 ──
  ctx.on('session/event', (session, event) => {
    // 用户停止: 手脚回合被取消 (turn/end aborted, cause user/hook) →
    // 复位闭环, 清理遗留的工具结果上下文, 等下一轮消息重新开始。
    // (大脑思考期被停止由 runMaintenance 信号中止, 走 advance 的 Abort 分支.)
    if (event?.type === 'turn/end') {
      const reason = event.data?.reason
      const cause = reason?.reason?.kind
      if (reason?.kind === 'aborted' && (cause === 'user' || cause === 'hook')) {
        const state = stateFor(session)
        state.phase = 'idle'
        state.stepsSinceReview = 0
        try {
          const agent = ctx.agents.get(session.id)
          if (agent !== undefined) {
            agent.inbox.splice('next-step', 0, agent.inbox.nextStep.length, [])
          }
        } catch { /* ignore */ }
        ctx.logger.info('[brain-orchestrator] turn aborted — loop reset, waiting for the next message')
      }
      return
    }
    if (event?.type !== 'user/message') return
    const source = event.data?.source
    const kind = source && typeof source === 'object' ? source.kind : undefined
    if (kind !== 'user') return
    const state = stateFor(session)
    if (state.phase !== 'idle' && state.phase !== 'done') return
    const text = (event.data?.content ?? [])
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
    if (!text.trim()) return
    state.phase = 'awaiting-brain'
    state.firstPrompt = text
    state.lastReport = text
    state.rounds = 0
    state.stepsSinceReview = 0
    state.modifyCount = 0
    state.passCount = 0
    state.failures = 0
    state.exploreStreak = 0
    state.explorePressure = false
    state.confusionStreak = 0
    state.confusionPressure = false
    state.reportSeq = event.seq
    restore(session, state)
  })

  // ── agent idle → 推进状态机 (emit 模式, 无 next) ────────────────────────
  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    const session = agent?.session
    if (!session) return
    const state = stateFor(session)
    if (state.phase === 'idle' || state.phase === 'done') return
    enqueue(agent, session, state)
  })
}
