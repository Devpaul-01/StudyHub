import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderWithProviders } from '@/test/render'
import { API, server } from '@/test/server'
import { AskLearnoraDialog, RefinePostDialog } from './post-ai-dialogs'

const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
const streamResponse = (body: string) => new HttpResponse(body, { headers: { 'Content-Type': 'text/event-stream' } })
const refineUrl = `${API}/student/posts/9/refine`
const original = { title: 'my tittle', content: 'teh body' }

const mountRefine = () => renderWithProviders(<RefinePostDialog postId={9} original={original} open onOpenChange={() => undefined} />)

describe('RefinePostDialog', () => {
  it('streams a rewrite, shows it beside the original, and applies it only when asked', async () => {
    let refineBody: unknown
    let applied: unknown
    server.use(
      http.post(refineUrl, async ({ request }) => {
        refineBody = await request.json()
        return streamResponse(sse({ type: 'start' }, { content: '{"title": "My ti' }, { content: 'tle"...' }, { type: 'done', success: true, refined: { title: 'My title', content: 'The body' } }))
      }),
      http.patch(`${API}/student/posts/9/apply-refinement`, async ({ request }) => {
        applied = await request.json()
        return HttpResponse.json({ status: 'success', data: { edited_at: '2026-12-19T10:00:00' } })
      }),
    )
    const user = userEvent.setup()
    mountRefine()
    await user.type(screen.getByLabelText('What should change? (optional)'), 'shorter')
    await user.click(screen.getByRole('button', { name: 'Refine' }))

    const mine = await screen.findByRole('region', { name: 'Your version' })
    const theirs = screen.getByRole('region', { name: 'Learnora’s version' })
    expect(within(mine).getByText('my tittle')).toBeInTheDocument()
    expect(within(theirs).getByText('My title')).toBeInTheDocument()
    expect(refineBody).toEqual({ instructions: 'shorter' })
    expect(applied).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Apply to my post' }))
    await waitFor(() => expect(applied).toEqual({ title: 'My title', content: 'The body' }))
  })

  it('discarding a rewrite saves nothing and goes back to the start', async () => {
    let applied = false
    server.use(
      http.post(refineUrl, () => streamResponse(sse({ type: 'done', success: true, refined: { title: 'T', content: 'C' } }))),
      http.patch(`${API}/student/posts/9/apply-refinement`, () => ((applied = true), HttpResponse.json({ status: 'success', data: {} }))),
    )
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    expect(await screen.findByRole('button', { name: 'Refine' })).toBeInTheDocument()
    expect(applied).toBe(false)
  })

  it('says so when the model’s answer could not be used', async () => {
    server.use(http.post(refineUrl, () => streamResponse(sse({ type: 'start' }, { content: 'oops' }, { type: 'done', success: false }))))
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t produce a usable rewrite')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows an error the stream reports', async () => {
    server.use(http.post(refineUrl, () => streamResponse(sse({ type: 'start' }, { error: 'No AI provider is currently available' }))))
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No AI provider is currently available')
  })

  it('reports a stream that ends without a result', async () => {
    server.use(http.post(refineUrl, () => streamResponse(sse({ type: 'start' }, { content: 'half' }))))
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('connection ended')
  })

  it('shows a refusal such as "only the author" as an error', async () => {
    server.use(http.post(refineUrl, () => HttpResponse.json({ status: 'error', message: 'Only the post author can refine this post' }, { status: 403 })))
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the post author')
  })

  it('Stop cancels the request and returns to the start without an error', async () => {
    let aborted = false
    server.use(
      http.post(refineUrl, ({ request }) => {
        request.signal.addEventListener('abort', () => (aborted = true))
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sse({ type: 'start' }, { content: 'abc' })))
            // never closes: the model is "still writing"
          },
        })
        return new HttpResponse(body, { headers: { 'Content-Type': 'text/event-stream' } })
      }),
    )
    const user = userEvent.setup()
    mountRefine()
    await user.click(screen.getByRole('button', { name: 'Refine' }))
    await screen.findByText(/Learnora is rewriting your post/)
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('button', { name: 'Refine' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(aborted).toBe(true))
  })
})

describe('AskLearnoraDialog', () => {
  const mountAsk = () => renderWithProviders(<AskLearnoraDialog postId={9} open onOpenChange={() => undefined} />)

  it('sends the question and shows the answer', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/student/posts/9/ask-learnora`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'success', data: { post_id: 9, question: 'Why?', answer: 'Because epsilon.' } })
      }),
    )
    const user = userEvent.setup()
    mountAsk()
    await user.type(screen.getByLabelText('Your question (optional)'), 'Why?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByText('Because epsilon.')).toBeInTheDocument()
    expect(body).toEqual({ question: 'Why?' })
  })

  it('asks for a summary when the question is empty, and shows a failure', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/student/posts/9/ask-learnora`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: 'error', message: 'Failed to get a response from the AI service' }, { status: 503 })
      }),
    )
    const user = userEvent.setup()
    mountAsk()
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side')
    expect(body).toEqual({})
  })
})
