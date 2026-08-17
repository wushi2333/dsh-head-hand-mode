/**
 * brain-hands 客户端插件 — 纯 JS 实现 (Cordis plugin rules: plain JS only).
 * 仅在当前会话的 agentPreset === 'brain-hands' 时:
 *  - 注册 'brain'(大脑对话) / 'hands'(手脚思维链+工具轨迹) 两个会话视图
 *  - 自动进入大脑视图 (见 AutoBrainView.js 的门控与播种机制)
 * 非 brain-hands 会话不显示"大脑/执行"标签。
 * 大脑消息经 brain-orchestrator 以 source.kind='brain-orchestrator' 注入会话,
 * 客户端投影为 context/steering 节点, 由 BrainView 按 [brain:kind] 前缀渲染。
 */
import { BrainView } from './BrainView.js'
import { HandsView } from './HandsView.js'
import { installBrainHandsGate } from './AutoBrainView.js'
import { zh, en } from './locales.js'

export const name = 'brain-hands'
export const inject = ['slots', 'locale']

const NS = 'brain-hands'

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'brain-hands: dictionaries')
  const t = ctx.locale.bind(NS)

  // ── 条件注册视图条目 (只有当前会话是 brain-hands 预设时才存在) ──────────
  let viewsOn = false
  let disposeViews = () => {}
  const registerViews = () => {
    if (viewsOn) return
    const d1 = ctx.slots.register({
      name: 'conversation.view',
      id: 'brain',
      order: 0,
      locale: NS,
      label: () => t('view.brain'),
    }, BrainView)
    const d2 = ctx.slots.register({
      name: 'conversation.view',
      id: 'hands',
      order: 20,
      locale: NS,
      label: () => t('view.hands'),
    }, HandsView)
    disposeViews = () => { d1(); d2() }
    viewsOn = true
  }
  const unregisterViews = () => {
    if (!viewsOn) return
    viewsOn = false
    disposeViews()
    disposeViews = () => {}
  }

  // 等待 'conversation.view' 声明 (ui-conversation 声明) 后再注册。
  let slotReady = false
  let wantViews = false
  const reconcileViews = () => {
    if (slotReady && wantViews) registerViews()
    if (!wantViews) unregisterViews()
  }
  ctx.slots.inject('conversation.view', () => {
    slotReady = true
    // 声明代际切换(HMR 重载)时旧条目已随声明级联卸载, 标志位重新对齐.
    viewsOn = false
    reconcileViews()
  })

  // ── 会话门控: 进入 brain-hands 会话 → 播种大脑视图 + 注册标签; 离开 → 注销 ──
  const sessions = ctx.get('sessions')
  installBrainHandsGate(ctx, sessions, {
    onEnter: () => {
      wantViews = true
      reconcileViews()
    },
    onLeave: () => {
      wantViews = false
      reconcileViews()
    },
  })
}
