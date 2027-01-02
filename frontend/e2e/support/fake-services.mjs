/**
 * Stand-ins for the two outside services the backend calls, so features that depend on them can be
 * tested end to end without credentials or network access:
 *
 *  1. The LLM gateway (an OpenAI-compatible `POST /v1/chat/completions`), so Learnora can be tested
 *     with real streaming and no real model.
 *  3. SMTP (port FAKE_GATEWAY_PORT + 15), see below.
 *  2. Cloudinary (`POST /v1_1/<cloud>/<type>/upload` and `/destroy`, plus `GET /files/...` for the
 *     stored bytes), used for profile pictures and chat attachments. The backend's Cloudinary SDK is
 *     pointed here with CLOUDINARY_UPLOAD_PREFIX=http://localhost:4010 (next to CLOUDINARY_CLOUD_NAME,
 *     CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET)
 *
 * What it says depends on markers in the latest user message:
 *   [slow]    a long reply, one word every 150 ms (to test Stop)
 *   [length]  a short reply cut off with finish_reason "length" (the reply can be continued)
 *   [fail]    HTTP 500 before any text
 *   (none)    a short echo that finishes normally
 *
 * Every gateway request is recorded: GET /__requests lists them, DELETE /__requests clears the list.
 * Cloudinary uploads are listed at GET /__uploads.
 */
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'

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
/** @type {Map<string, { bytes: Buffer; type: string }>} */
const files = new Map()
let uploads = []
const readBody = async (req) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  return Buffer.concat(chunks)
}

// ---- SMTP sink: keeps outgoing mail so tests can follow the links in it. GET /__mail lists it. ----
let mail = []
createTcpServer((socket) => {
  let buffer = ''
  let data = null
  let to = ''
  socket.on('error', () => {})
  socket.write('220 fake\r\n')
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8')
    let end
    while ((end = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (data !== null) {
        if (line === '.') {
          mail.push({ to, raw: data })
          data = null
          socket.write('250 OK\r\n')
        } else data += `${line}\n`
        continue
      }
      const verb = line.slice(0, 4).toUpperCase()
      if (verb === 'EHLO') socket.write('250-fake\r\n250 AUTH PLAIN\r\n')
      else if (verb === 'AUTH') socket.write('235 OK\r\n')
      else if (verb === 'DATA') {
        data = ''
        socket.write('354 go\r\n')
      } else if (verb === 'QUIT') socket.end('221 bye\r\n')
      else {
        if (verb === 'RCPT') to = line.replace(/.*<(.*)>.*/, '$1')
        socket.write('250 OK\r\n')
      }
    }
  })
}).listen(PORT + 15)

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/health') return json(200, { ok: true })
  if (url.pathname === '/__mail') return json(200, mail)
  if (url.pathname === '/__requests') {
    if (req.method === 'DELETE') seen = []
    return json(200, seen)
  }

  // ---- Cloudinary ----
  const cloud = url.pathname.match(/^\/v1_1\/([^/]+)\/(image|video|raw|auto)\/(upload|destroy)$/)
  if (cloud && req.method === 'POST') {
    const [, name, rtype, action] = cloud
    const buf = await readBody(req)
    const form = await new Request('http://x/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] ?? '' }, body: buf }).formData()
    if (action === 'destroy') {
      files.delete(String(form.get('public_id')))
      return json(200, { result: 'ok' })
    }
    const file = form.get('file')
    const folder = form.get('folder') ? `${form.get('folder')}/` : ''
    const publicId = `${folder}${form.get('public_id') ?? Math.random().toString(36).slice(2)}`
    const bytes = file && typeof file !== 'string' ? Buffer.from(await file.arrayBuffer()) : Buffer.from(String(file ?? ''))
    const type = file && typeof file !== 'string' && file.type ? file.type : 'application/octet-stream'
    const ext = (file && typeof file !== 'string' && file.name?.includes('.')) ? file.name.split('.').pop() : ''
    files.set(publicId, { bytes, type })
    uploads.push({ public_id: publicId, bytes: bytes.length, type })
    const secure = `http://localhost:${PORT}/files/${encodeURI(publicId)}`
    // Attachments only accept https links on Cloudinary's domain, so answer like the real thing.
    const link = /^(posts|post_resources|messages|threads?)[/_]/.test(publicId) ? `https://res.cloudinary.com/${name}/raw/upload/${publicId}` : secure
    return json(200, { public_id: publicId, version: 1, resource_type: rtype === 'auto' ? 'image' : rtype, type: 'upload', bytes: bytes.length, format: ext, url: link, secure_url: link, cloud: name })
  }
  if (url.pathname === '/__uploads') {
    if (req.method === 'DELETE') uploads = []
    return json(200, uploads)
  }
  if (url.pathname.startsWith('/files/')) {
    const f = files.get(decodeURI(url.pathname.slice('/files/'.length)))
    if (!f) return json(404, { error: 'no such file' })
    res.writeHead(200, { 'Content-Type': f.type, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' })
    return res.end(f.bytes)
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

  const notes = messages.some((m) => m.role === 'system' && m.text.includes('meeting notes assistant'))
    ? JSON.stringify({ topics_discussed: ['Limits'], decisions_made: ['Meet on Friday'], action_items: [], open_questions: [], summary: 'The group planned revision.' })
    : null

  if (body.stream !== true) {
    if (notes) return json(200, { choices: [{ message: { role: 'assistant', content: notes }, finish_reason: 'stop' }] })
    // Non-streaming calls are used for things like generating a conversation title.
    return json(200, { choices: [{ message: { role: 'assistant', content: 'E2E conversation title' }, finish_reason: 'stop' }] })
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
  let closed = false
  res.on('close', () => { closed = true })
  const send = (delta, finish) => res.write(`data: ${JSON.stringify({ choices: [{ delta: delta ? { content: delta } : {}, finish_reason: finish ?? null }] })}\n\n`)

  let words, delay, finish = 'stop'
  // The meeting summary and the post refiner each ask for one JSON object back.
  if (notes) { words = [notes]; delay = 10 }
  else if (lastUser.includes('JSON object now')) { words = [JSON.stringify({ title: 'A clearer title', content: 'A clearer body.' })]; delay = 10 }
  else if (lastUser.includes('[slow]')) { words = Array.from({ length: 80 }, (_, i) => `word${i + 1}`); delay = 150 }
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
