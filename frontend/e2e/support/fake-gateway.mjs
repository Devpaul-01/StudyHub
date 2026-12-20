/**
 * A stand-in for the LLM gateway (an OpenAI-compatible `POST /v1/chat/completions`), so Learnora can
 * be tested end to end, streaming included, without a real model.
 *
 * What it says depends on markers in the latest user message:
 *   [slow]    a long reply, one word every 150 ms (to test Stop)
 *   [length]  a short reply cut off with finish_reason "length" (the reply can be continued)
 *   [fail]    HTTP 500 before any text
 *   (none)    a short echo that finishes normally
 *
 * Every request is recorded: GET /__requests lists them, DELETE /__requests clears the list.
 */
import { createServer } from 'node:http'

const PORT = Number(process.env.FAKE_GATEWAY_PORT ?? 4010)
/** @type {{ stream: boolean; model?: string; messages: { role: string; text: string; images: number }[] }[]} */
let seen = []

const textOf = (content) => {
  if (typeof content === 'string') return { text: content, images: 0 }
  const parts = Array.isArray(content) ? content : []
  return {
    text: parts.filter((p) => p?.type === 'text').map((p) => p.text).join('\n'),
    images: parts.filter((p) => p?.type === 'image_url').length,
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/health') return json(200, { ok: true })
  if (url.pathname === '/__requests') {
    if (req.method === 'DELETE') seen = []
    return json(200, seen)
  }
  if (url.pathname === '/v1/models') return json(200, { data: [{ id: 'e2e-model', object: 'model' }] })
  if (url.pathname !== '/v1/chat/completions' || req.method !== 'POST') return json(404, { error: { message: 'not found' } })

  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw || '{}')
  const messages = (body.messages ?? []).map((m) => ({ role: m.role, ...textOf(m.content) }))
  seen.push({ stream: body.stream === true, model: body.model, messages })

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text ?? ''
  if (lastUser.includes('[fail]')) return json(500, { error: { message: 'upstream exploded', type: 'server_error' } })

  if (body.stream !== true) {
    // Non-streaming calls are used for things like generating a conversation title.
    return json(200, { choices: [{ message: { role: 'assistant', content: 'E2E conversation title' }, finish_reason: 'stop' }] })
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  let closed = false
  res.on('close', () => { closed = true })
  const send = (delta, finish) => res.write(`data: ${JSON.stringify({ choices: [{ delta: delta ? { content: delta } : {}, finish_reason: finish ?? null }] })}\n\n`)

  let words, delay, finish = 'stop'
  if (lastUser.includes('[slow]')) { words = Array.from({ length: 80 }, (_, i) => `word${i + 1}`); delay = 150 }
  else if (lastUser.includes('[length]')) { words = ['This', 'reply', 'stops', 'half', 'way', 'through']; delay = 20; finish = 'length' }
  else { words = `Echo: ${lastUser.replace(/\s+/g, ' ').slice(0, 80)}. That is the whole answer.`.split(' '); delay = 15 }

  for (const w of words) {
    if (closed) return
    send(`${w} `)
    await sleep(delay)
  }
  if (closed) return
  send('', finish)
  if (finish === 'stop') res.write('data: [DONE]\n\n')
  res.end()
})

server.listen(PORT, () => console.log(`fake gateway on :${PORT}`))
