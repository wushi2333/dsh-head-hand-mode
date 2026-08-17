/**
 * HandsView — 手脚执行视图 (纯 JS, React.createElement).
 * 按 seq 合并两类节点, 呈现手脚的完整轨迹:
 *  - assistant 节点 → 手脚思维链(reasoning 块, 💭 折叠)+ 手脚输出(text 块)
 *  - tool-result 节点 → 工具名/参数/结果(折叠)/错误标记
 */
import { createElement, useState } from 'react'
import { MessageText, DisclosureRow } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './views.module.css'

function blockText(content) {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const b of content) {
    if (b && b.type === 'text' && typeof b.text === 'string') out += b.text
  }
  return out
}

/** 从会话快照提取手脚轨迹 (assistant 思维链/输出 + tool-result), 按 seq 排序. */
function extractHandsEntries(snapshot) {
  if (!snapshot) return []
  const nodes = snapshot.nodes
  if (!Array.isArray(nodes)) return []
  const entries = []
  for (const node of nodes) {
    if (!node) continue
    if (node.kind === 'assistant') {
      const blocks = Array.isArray(node.blocks) ? node.blocks : []
      for (const b of blocks) {
        if (b && b.kind === 'reasoning' && typeof b.text === 'string' && b.text.trim()) {
          entries.push({ seq: node.seq, kind: 'reasoning', text: b.text })
        }
      }
      const text = blocks
        .filter((b) => b && b.kind === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
      if (text.trim()) entries.push({ seq: node.seq, kind: 'message', text })
      continue
    }
    if (node.kind !== 'tool-result') continue
    const call = node.call
    entries.push({
      seq: node.seq,
      kind: 'tool',
      name: call && call.name ? call.name : 'tool',
      args: call && call.argsRaw ? call.argsRaw.slice(0, 500) : '',
      result: blockText(node.content).slice(0, 2000),
      isError: !!node.isError,
    })
  }
  entries.sort((a, b) => a.seq - b.seq)
  return entries
}

export function HandsView({ useSession, t }) {
  const snapshot = useSession((s) => s)
  const [open, setOpen] = useState({})
  const entries = extractHandsEntries(snapshot)

  if (entries.length === 0) {
    return createElement('div', { className: css.empty },
      (t && t('empty')) || 'No tool executions yet')
  }

  return createElement('div', { className: css.root },
    entries.map((entry, i) => {
      if (entry.kind === 'reasoning') {
        return createElement(DisclosureRow, {
          key: i,
          icon: createElement('span', null, '💭'),
          title: (t && t('handsThinking')) || 'Hands thinking',
          open: !!open[i],
          expandable: true,
          onToggle: () => setOpen((prev) => ({ ...prev, [i]: !prev[i] })),
        }, createElement(MessageText, { text: entry.text }))
      }
      if (entry.kind === 'message') {
        return createElement('div', { key: i, className: css.handsMessage },
          createElement('div', { className: css.handsMessageLabel },
            createElement('span', { className: css.handsIcon }, '🛠️'),
            (t && t('handsSays')) || 'Hands'),
          createElement(MessageText, { text: entry.text }))
      }
      const children = [
        createElement('div', { key: 'head', className: css.toolHead },
          createElement('span', { className: css.toolName }, entry.name),
          createElement('span', { className: css.toolSeq }, '#' + entry.seq),
          entry.isError
            ? createElement('span', { className: css.errorBadge }, (t && t('error')) || 'error')
            : null),
        createElement('pre', { key: 'args', className: css.args }, entry.args),
      ]
      if (entry.result) {
        children.push(createElement(DisclosureRow, {
          key: 'res',
          icon: createElement('span', null, '🔧'),
          title: (t && t('result')) || 'Result',
          open: !!open[i],
          expandable: true,
          onToggle: () => setOpen((prev) => ({ ...prev, [i]: !prev[i] })),
        }, createElement('pre', { className: css.result }, entry.result)))
      }
      return createElement('div', {
        key: i,
        className: `${css.toolRow}${entry.isError ? ` ${css.toolError}` : ''}`,
      }, children)
    }))
}
