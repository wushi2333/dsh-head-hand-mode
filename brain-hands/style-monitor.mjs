/**
 * style-monitor.mjs — hands reasoning-style monitor (Cordis-conformant).
 *
 * Counts "we need" vs "let me" in the hands session's reasoning and reports
 * the cumulative tallies via the logger (and, when configured, POSTs them to
 * the brain API so the supervising brain can steer the hands back to the
 * "we" perspective when the style drifts).
 *
 * EVENT SOURCE: reasoning arrives live as `assistant/chunk` events whose
 * chunk is a `reasoning-delta`; the complete assembled block lands as a
 * `block-end` chunk carrying the full `reasoning` block text. The monitor
 * counts on block-end (whole-block regex, so phrases never split across
 * token boundaries) and flushes any unterminated delta run at `step/end` so
 * an interrupted stream still contributes.
 *
 * Cordis discipline:
 *  - `Config` is a schemastery schema; every knob (report cadence, style
 *    budget, brain endpoint) is set from the preset's `agent.cordis.yml`
 *    `config` block — the supervisor changes modes without touching code.
 *  - `inject: ['sessions']`; the plugin is observe-only (emit-mode event
 *    listeners, never a waterfall short-circuit).
 *  - The monitor never mutates the session.
 */
import z from '@deepseek-ai/schemastery'

export const name = 'style-monitor'
export const inject = ['sessions']

export const Config = z.object({
  reportEvery: z.number().step(1).min(1).default(5),
  budget: z.object({
    weMin: z.number().step(1).min(0).default(1),
    letMax: z.number().step(1).min(0).default(0),
  }).default({ weMin: 1, letMax: 0 }),
  brainUrl: z.string().default(''),
  brainApiKey: z.string().default(''),
  enabled: z.boolean().default(true),
})

export function apply(ctx, config) {
  if (!config.enabled) return
  const { reportEvery, budget, brainUrl, brainApiKey } = config

  // Per-session tallies (sessions stay apart inside the standing mount).
  const tallies = new Map()

  function tallyFor(session) {
    let t = tallies.get(session)
    if (!t) {
      t = { we: 0, letMe: 0, blocks: 0, lastReport: 0, pending: '' }
      tallies.set(session, t)
    }
    return t
  }

  /** Count one complete reasoning block text (whole-block, no token splits). */
  function countText(t, text) {
    if (typeof text !== 'string' || text.length === 0) return
    if (/\bwe need\b/i.test(text)) t.we += 1
    if (/\blet me\b/i.test(text)) t.letMe += 1
  }

  function report(session, t, reason) {
    const drift = t.letMe > budget.letMax && t.we < budget.weMin
    ctx.logger.info(
      `[style-monitor] ${reason}: we_need=${t.we} let_me=${t.letMe} blocks=${t.blocks} ${drift ? 'DRIFT' : 'ok'}`,
    )
    if (drift && brainUrl && brainApiKey) {
      // Fire-and-forget brain notice; never block the agent loop.
      const body = JSON.stringify({
        monitor: 'hands-style',
        sessionId: session.id,
        we_need: t.we,
        let_me: t.letMe,
        drift: true,
        guidance: 'Re-plan in the "we" perspective: give the executor a we-style directive.',
      })
      try {
        void fetch(brainUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${brainApiKey}` },
          body,
        }).catch((error) => {
          ctx.logger.warn(`[style-monitor] brain notice failed: ${String((error && error.message) || error)}`)
        })
      } catch (error) {
        ctx.logger.warn(`[style-monitor] brain notice unavailable: ${String((error && error.message) || error)}`)
      }
    }
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'assistant/chunk') {
      const chunk = event.data?.chunk
      if (!chunk) return
      if (chunk.type === 'reasoning-delta') {
        const t = tallyFor(session)
        t.pending += typeof chunk.text === 'string' ? chunk.text : ''
        return
      }
      if (chunk.type === 'block-end' && chunk.block?.type === 'reasoning') {
        const t = tallyFor(session)
        const text = `${t.pending}${typeof chunk.block.text === 'string' ? chunk.block.text : ''}`
        t.pending = ''
        countText(t, text)
        t.blocks += 1
        if (t.blocks - t.lastReport >= reportEvery) {
          t.lastReport = t.blocks
          report(session, t, `block ${t.blocks}`)
        }
      }
      return
    }
    if (event?.type === 'step/end') {
      // Flush an unterminated delta run (interrupted stream): count what exists.
      const t = tallyFor(session)
      if (t.pending) {
        countText(t, t.pending)
        t.pending = ''
        t.blocks += 1
      }
    }
  })

  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle') return
    const session = agent.session
    const t = tallies.get(session)
    if (t && t.blocks > 0 && t.blocks !== t.lastReport) {
      t.lastReport = t.blocks
      report(session, t, 'idle')
    }
  })
}
