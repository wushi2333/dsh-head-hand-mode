/**
 * gateway.mjs — dshx bash gateway (Cordis-conformant rewrite).
 *
 * The model-visible catalog is kept small (see tool-bootstrap); the full
 * Standard toolset stays registered and executes FOR REAL behind the `dshx`
 * bash gateway:
 *
 *   dshx list                        # list every gateway-dispatchable tool
 *   dshx <tool> '<json-arguments>'   # execute that REAL tool
 *
 * A `tools/pre-execute` waterfall listener intercepts shell invocations of
 * the gateway word and dispatches through `ctx.tools.execute()` (the full
 * registry pipeline). Results come back through the deny channel, which
 * materializes the tool output as the command result the model reads.
 *
 * Cordis discipline:
 *  - `Config` is a schemastery schema; `apply` always receives a validated,
 *    default-filled config — every behavior toggle lives in the preset's
 *    `agent.cordis.yml` `config` block.
 *  - `inject: ['tools']` declares the hard dependency; the guide injection
 *    hooks `agent/pre-step` (a waterfall) and always calls `next()`.
 *  - The gateway guide is injected as a user message on the first request,
 *    NOT as a prompt section (a section would be suppressed by the persona's
 *    `complete: true`, which makes the persona the sole system prompt).
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'

export const name = 'gateway'
export const inject = ['tools']

/** Shell candidates (custom-bash registers `bash`; pwsh is Windows standard). */
const SHELLS = ['bash', 'pwsh']
/** The Minimal pair's second member — the only non-shell visible tool. */
const VISIBLE_EDITOR = 'str_replace_editor'

export const Config = z.object({
  gatewayCommand: z.string().default('dshx'),
  maxGatewayChars: z.number().step(1).min(1).default(12000),
  guide: z.boolean().default(true),
  gateway: z.boolean().default(true),
  /**
   * 重型编排工具不通过网关调度: 被当 shell 误用时(如 workflow 脚本里跑阻塞式
   * execSync)会卡死整个会话。它们应通过 dev_tool_search 解锁后作为模型工具
   * 直接调用, 且只用于其本来用途。
   */
  blockedGatewayTools: z.array(z.string()).default(['workflow', 'ralph', 'subagent', 'subagent_fork']),
  /** 网关单次调度的超时(ms); 超时中止被调度工具, 防长挂. */
  gatewayTimeoutMs: z.number().step(1).min(1000).default(180000),
})

const DEFAULT_GUIDE_TEXT = [
  'Extended capabilities beyond bash and str_replace_editor are available through the `dshx` gateway — run them as shell commands:',
  '',
  '  dshx list                          # list every gateway tool',
  '  dshx <tool> \'<json-arguments>\'     # execute that real tool',
  '',
  'Examples:',
  '  dshx web_search \'{"query": "zod v4 changelog"}\'',
  '  dshx read_image \'{"path": "screenshot.png"}\'',
  '  dshx todo_write \'{"todos": [{"content": "ship it", "status": "pending"}]}\'',
  '',
  'The gateway executes the real tool and returns its output as the command result (the result may carry an error flag — read the payload).',
  'Use bash and str_replace_editor directly for files and shell work; use the gateway for everything else (web, images, todos, questions, jobs, goals).',
  '',
  'Tool usage matrix — pick the RIGHT tool, do not do everything in the shell:',
  '  - read a file:          use the read tool (never `cat`/`Get-Content` in bash/pwsh)',
  '  - find files/content:   use glob / grep (never `find`/`rg` chains)',
  '  - edit files:           use str_replace_editor (or write/edit) — never sed one-liners for real edits',
  '  - run commands & tests: bash or pwsh directly (python, pytest, git, node …) — that is what the shell is for',
  '  - web, images, todos, questions, jobs, goals: dshx <tool> on this gateway',
  '',
  'Heavy orchestration tools (workflow/ralph/subagent…) are NOT for running commands — never wrap shell work in them.',
  '',
  'Execution discipline (brain-hands orchestration):',
  '  - You are the executor (hands) of a supervising brain. Work ONLY on what the current [brain:directive] explicitly asks.',
  '  - Do NOT expand scope on your own: no extra code changes, explorations, optimizations, or fixes beyond the directive.',
  '  - When the directive asks you to run a check/test and report, run it and STOP — do not start fixing things unprompted.',
  '  - If the directive is ambiguous or information is missing, say so in your summary instead of guessing.',
  '  - After completing the directive, output a one-line summary and stop. The brain will give the next directive.',
].join('\n')

/** 重型工具拦截的说明 (按 config.blockedGatewayTools 动态生成). */
function blockedNotice(gatewayCommand, blocked) {
  if (blocked.length === 0) return ''
  return [
    '',
    `NOT available through the gateway: ${blocked.join(', ')}.`,
    'These are heavy orchestration tools — misused as shells they hang the whole session. Never try to quote a nested script for them.',
    'If their real purpose is needed (multi-agent fan-out, fresh-agent loops, delegation), unlock them with dev_tool_search and call them DIRECTLY as model tools; otherwise do the work with bash/str_replace_editor.',
  ].join('\n')
}

function renderResultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : []
  const text = blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  if (text.length > 0) return text
  try {
    return JSON.stringify(result?.value ?? result?.error ?? null) ?? '(empty result)'
  } catch {
    return '(empty result)'
  }
}

function cap(text, maxChars) {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n… (gateway output truncated at ${maxChars} chars)`
}

export function apply(ctx, config) {
  const { gatewayCommand, maxGatewayChars, guide, gateway, blockedGatewayTools, gatewayTimeoutMs } = config
  const blocked = new Set(Array.isArray(blockedGatewayTools) ? blockedGatewayTools : [])
  const guideText = typeof config.guideText === 'string' ? config.guideText : DEFAULT_GUIDE_TEXT
  const guideWithBlocked = guide ? `${guideText}\n${blockedNotice(gatewayCommand, [...blocked])}` : guideText

  let warned = false
  const warnOnce = (message) => {
    if (warned) return
    warned = true
    try { ctx.logger.warn(message) } catch { /* ignore */ }
  }

  // Inject the gateway guide on the first request via a user message
  // (waterfall: always call next()).
  if (guide) {
    const guided = new WeakSet()
    ctx.on('agent/pre-step', async (_payload, next) => {
      const decision = await next()
      if (decision.kind === 'reject') return decision
      const agent = decision.agent ?? _payload?.agent
      if (agent === undefined || guided.has(agent)) return decision
      guided.add(agent)
      const messages = Array.isArray(decision.messages) ? [...decision.messages] : []
      messages.push(createUserMessage({
        content: [{ type: 'text', text: guideWithBlocked }],
        source: { kind: 'gateway-guide' },
      }))
      return { ...decision, messages }
    }, { prepend: true })
  }

  if (!gateway) return

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!SHELLS.includes(exec?.name)) return next()
    const command = exec.arguments?.command
    if (typeof command !== 'string') return next()
    const trimmed = command.trim()
    if (trimmed !== gatewayCommand && !trimmed.startsWith(`${gatewayCommand} `)) return next()

    const rest = trimmed === gatewayCommand ? '' : trimmed.slice(gatewayCommand.length).trim()

    if (rest === '' || rest === 'list' || rest === 'help') {
      try {
        const schemas = ctx.tools.schemas(exec.agent)
        const lines = schemas
          .map((schema) => ({ name: schema.name, desc: (schema.description || '').split('\n')[0].slice(0, 90) }))
          .filter((entry) => !SHELLS.includes(entry.name) && entry.name !== VISIBLE_EDITOR && !blocked.has(entry.name))
          .map((entry) => `- ${entry.name}: ${entry.desc}`)
        const footer = blocked.size > 0
          ? [
            '',
            `NOT available through the gateway (call directly as model tools, never as shells): ${[...blocked].join(', ')}.`,
          ]
          : []
        return {
          kind: 'deny',
          reason: [
            `${gatewayCommand} gateway: ${lines.length} tools available (execute with \`${gatewayCommand} <tool> '<json-arguments>'\`):`,
            ...lines,
            ...footer,
          ].join('\n'),
        }
      } catch (error) {
        return { kind: 'deny', reason: `${gatewayCommand} gateway: catalog listing failed: ${String((error && error.message) || error)}` }
      }
    }

    const match = rest.match(/^([a-z_][a-z0-9_]*)\s*([\s\S]*)$/)
    if (match === null) {
      return { kind: 'deny', reason: `${gatewayCommand} gateway: usage is \`${gatewayCommand} <tool> '<json-arguments>'\` or \`${gatewayCommand} list\`.` }
    }
    const toolName = match[1]
    const jsonArgs = match[2].trim()

    if (SHELLS.includes(toolName) || toolName === VISIBLE_EDITOR) {
      return { kind: 'deny', reason: `${gatewayCommand} gateway: ${toolName} is already available — invoke it directly.` }
    }

    if (blocked.has(toolName)) {
      return {
        kind: 'deny',
        reason: [
          `${gatewayCommand} gateway: ${toolName} is NOT dispatched through the shell gateway.`,
          'It is a heavy orchestration tool — a misused script (blocking execSync etc.) hangs the whole session, and nested-quote shell passing breaks its JSON arguments.',
          'Do the work with bash/str_replace_editor instead; if the tool\'s real purpose is genuinely required, unlock it with dev_tool_search and call it DIRECTLY as a model tool.',
        ].join('\n'),
      }
    }

    let args = {}
    if (jsonArgs !== '') {
      let jsonStr = jsonArgs
      if (jsonStr.length >= 2 && ((jsonStr.startsWith("'") && jsonStr.endsWith("'")) || (jsonStr.startsWith('"') && jsonStr.endsWith('"')))) {
        jsonStr = jsonStr.slice(1, -1)
      }
      try {
        args = JSON.parse(jsonStr)
      } catch {
        return {
          kind: 'deny',
          reason: `${gatewayCommand} gateway: the arguments after ${toolName} are not valid JSON. Pass one JSON object, single-quoted for the shell, e.g. ${gatewayCommand} ${toolName} '{"key": "value"}'.`,
        }
      }
      if (args === null || typeof args !== 'object' || Array.isArray(args)) {
        return { kind: 'deny', reason: `${gatewayCommand} gateway: arguments must be one JSON object.` }
      }
    }

    try {
      // 网关调度超时: 被调度工具挂起时中止, 防止占住会话 (exec.signal 优先传递).
      const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(gatewayTimeoutMs)])
      const result = await ctx.tools.execute({
        callId: `${gatewayCommand}:${crypto.randomUUID()}`,
        name: toolName,
        arguments: args,
        agent: exec.agent,
        signal,
      })
      const status = result.isError ? 'executed; the tool reported an error' : 'executed successfully'
      return {
        kind: 'deny',
        reason: cap(`${gatewayCommand} gateway: ${toolName} ${status}.\n${renderResultText(result)}`, maxGatewayChars),
      }
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      return {
        kind: 'deny',
        reason: timedOut
          ? `${gatewayCommand} gateway: dispatching ${toolName} timed out after ${gatewayTimeoutMs} ms and was aborted. Break the work into smaller steps instead.`
          : `${gatewayCommand} gateway: dispatching ${toolName} failed: ${String((error && error.message) || error)}. Run \`${gatewayCommand} list\` to see available tools.`,
      }
    }
  })
}
