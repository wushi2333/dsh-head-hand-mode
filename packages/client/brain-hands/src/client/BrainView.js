/**
 * BrainView — 大脑对话视图 (纯 JS, React.createElement).
 *
 * 大脑消息由 brain-orchestrator 以 source.kind='brain-orchestrator' 注入会话。
 * 客户端投影: source.kind !== 'user' 的 user/message 成为 'context' 节点,
 * 被 agent 认领的 next-step 注入成为 'steering' 节点 — 两种都是大脑消息。
 * 人类任务消息是 source.kind='user' 的 'user' 节点, 以 "发给大脑" 呈现。
 * 思维链 ([brain:reasoning]) 用 DisclosureRow 折叠显示 (🧠), 最新一条自动展开。
 */
import { createElement, useEffect, useState } from 'react'
import { MessageText, DisclosureRow } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './views.module.css'

/** 解析 [brain:kind] 前缀. */
function parseBrainMessage(text) {
  const m = text.match(/^\[brain:([a-z]+)\]\s*([\s\S]*)$/)
  if (m) return { kind: m[1] || 'plain', body: m[2] || '' }
  return { kind: 'plain', body: text }
}

/** 从快照节点抽 text (仅叶子字段, 不序列化活数据). */
function nodeText(node) {
  const blocks = node && node.content ? node.content : []
  let out = ''
  for (const b of blocks) {
    if (b && b.type === 'text' && typeof b.text === 'string') out += b.text
  }
  return out
}

/** 读取节点的 source.kind (source 在快照里是 opaque JSON). */
function sourceKind(node) {
  const src = node && node.source
  return src && typeof src === 'object' ? src.kind : undefined
}

/**
 * 从会话快照抽取大脑消息条目。
 *  - 人类任务消息: kind='user' 且 source.kind='user'
 *  - 大脑消息: source.kind='brain-orchestrator' (投影为 context/steering/user 皆可)
 */
function extractBrainEntries(snapshot) {
  if (!snapshot) return []
  const nodes = snapshot.nodes
  if (!Array.isArray(nodes)) return []
  const entries = []
  for (const node of nodes) {
    if (!node) continue
    const kind = sourceKind(node)
    if (node.kind === 'user' && kind === 'user') {
      entries.push({ kind: 'task', body: nodeText(node), reasoning: '' })
      continue
    }
    if (kind !== 'brain-orchestrator') continue
    if (node.kind !== 'context' && node.kind !== 'steering' && node.kind !== 'user') continue
    const text = nodeText(node)
    let reasoning = ''
    let body = text
    const rm = text.match(/^\[brain:reasoning\]\s*([\s\S]*?)\n\n\[brain:[a-z]+\]/)
    if (rm) {
      reasoning = rm[1] || ''
      body = text.slice(rm[0].length)
    }
    const parsed = parseBrainMessage(body)
    entries.push({ kind: parsed.kind, body: parsed.body, reasoning })
  }
  return entries
}

export function BrainView({ useSession, t }) {
  const snapshot = useSession((s) => s)
  const [openReasoning, setOpenReasoning] = useState({})
  const entries = extractBrainEntries(snapshot)

  // 最新一条思维链自动展开 (大脑正在想什么立即可见; 旧的可手动折叠).
  const lastReasoningIndex = entries.reduce((acc, entry, i) => (entry.reasoning ? i : acc), -1)
  useEffect(() => {
    if (lastReasoningIndex < 0) return
    setOpenReasoning((prev) => (prev[lastReasoningIndex] ? prev : { ...prev, [lastReasoningIndex]: true }))
  }, [lastReasoningIndex])

  if (entries.length === 0) {
    return createElement('div', { className: css.empty },
      (t && t('view.empty')) || 'Waiting for the brain…')
  }

  const labels = {
    directive: t ? t('directive') : 'Brain directive',
    progress: t ? t('progress') : 'Brain',
    done: t ? t('done') : 'Brain result',
  }

  return createElement('div', { className: css.root },
    entries.map((entry, i) => {
      if (entry.kind === 'task') {
        return createElement('div', { key: i, className: css.brainTask },
          createElement('div', { className: css.brainTaskLabel },
            createElement('span', { className: css.brainIcon }, '🧠'),
            (t && t('sentToBrain')) || 'Sent to brain'),
          createElement(MessageText, { text: entry.body }))
      }
      const label = labels[entry.kind] || 'Brain'
      const children = []
      if (entry.reasoning) {
        children.push(createElement(DisclosureRow, {
          key: 'r',
          icon: createElement('span', null, '🧠'),
          title: (t && t('reasoning')) || 'Thinking',
          open: !!openReasoning[i],
          expandable: true,
          onToggle: () => setOpenReasoning((prev) => ({ ...prev, [i]: !prev[i] })),
        }, createElement(MessageText, { text: entry.reasoning })))
      }
      children.push(createElement('div', { key: 'l', className: css.brainMessageLabel }, label))
      children.push(createElement(MessageText, { key: 'b', text: entry.body }))
      return createElement('div', {
        key: i,
        className: `${css.brainMessage} ${css['brain-' + entry.kind] || ''}`,
      }, children)
    }))
}
