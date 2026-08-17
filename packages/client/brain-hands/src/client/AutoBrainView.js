/**
 * AutoBrainView — brain-hands 会话门控 + 自动进入大脑视图 (纯 JS).
 *
 * 两个行为只在「当前会话的 agentPreset === 'brain-hands'」时生效:
 *
 *  1. 视图播种: ui-conversation 的会话视图选择持久化在 chat store
 *     (persist: 'dsh.conversation.chat', 会话实例键 = `<persist>.<sessionId>`),
 *     store 实例构造时 rehydrate。这里在 React 渲染会话视图组件之前把该
 *     单元格的 view 预置为 'brain' —— 打开会话即落在大脑页, 无需刷新。
 *  2. 视图注册门控: 由调用方 (index.js) 在 onEnter/onLeave 里注册/注销
 *     'brain'/'hands' 两个 conversation.view 条目 —— 非 brain-hands 会话
 *     完全不显示"大脑/执行"标签。
 *
 * 节奏保证: 订阅 sessions.list (服务级快照源)。会话切换先写 list 快照,
 * 再同步通知所有订阅者, 最后 React 才异步渲染 —— 本回调注册得足够早,
 * 播种与条目注册/注销都发生在会话视图组件挂载之前。
 *
 * 播种只写 localStorage 单元格(无官方 API 可用); 全部包在 try/catch 里:
 * 存储不可用/结构变化时静默跳过, 绝不破坏会话打开。会话被移除时官方
 * pruneStoreScope 会清掉该键, 不会泄漏。
 */
const BRAIN_PRESET = 'brain-hands'
const CHAT_PERSIST = 'dsh.conversation.chat'
const BRAIN_VIEW_ID = 'brain'

/** 把一个会话的持久化视图选择预置为大脑视图. */
function seedBrainView(sessionId) {
  if (typeof localStorage === 'undefined') return
  try {
    const key = `${CHAT_PERSIST}.${sessionId}`
    const raw = localStorage.getItem(key)
    if (raw === null) {
      // 从未持久化过: 写出 store 的初始形状, 视图指向大脑页.
      localStorage.setItem(key, JSON.stringify({ selection: null, draft: '', view: BRAIN_VIEW_ID, inspect: null }))
      return
    }
    const state = JSON.parse(raw)
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      if (state.view === BRAIN_VIEW_ID) return // 已指向大脑页, 无需重复写
      state.view = BRAIN_VIEW_ID
      localStorage.setItem(key, JSON.stringify(state))
    }
  } catch {
    // 解析/写入失败静默跳过: 播种是增强, 不能破坏会话打开.
  }
}

/**
 * 安装 brain-hands 会话门控: 当前会话进入 brain-hands 预设时调用
 * onEnter(并先播种大脑视图), 离开时调用 onLeave。订阅归插件 fiber 所有
 * (ctx.effect), 卸载自动清理。
 * @param ctx - 插件上下文 (生命周期归属).
 * @param sessions - 客户端 sessions 服务 (list 快照源, 可选).
 * @param handlers - { onEnter, onLeave } 门控回调.
 */
export function installBrainHandsGate(ctx, sessions, handlers) {
  if (sessions === undefined) return
  const { onEnter, onLeave } = handlers
  let entered = false
  const refresh = () => {
    try {
      const { current, byId } = sessions.list.getSnapshot()
      const isBrainHands = current !== undefined && byId[current]?.agentPreset === BRAIN_PRESET
      if (isBrainHands && !entered) {
        entered = true
        seedBrainView(current)
        try { onEnter() } catch { /* 回调失败不阻塞门控 */ }
      } else if (!isBrainHands && entered) {
        entered = false
        try { onLeave() } catch { /* 回调失败不阻塞门控 */ }
      }
    } catch {
      // 快照读取异常时跳过本轮.
    }
  }
  ctx.effect(() => sessions.list.subscribe(refresh), 'brain-hands: session gate')
  refresh()
}
