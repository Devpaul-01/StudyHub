import { describe, expect, it } from 'vitest'
import { describeActivity } from './activity'
import { fromLocalInput, toLocalInput } from './due-date'

describe('describeActivity', () => {
  it('describes homework activity with the assignment and subject', () => {
    expect(describeActivity('started_homework', { assignment_title: 'Set 5', subject: 'Calculus' }).text).toBe('started Set 5 (Calculus)')
    expect(describeActivity('offered_help', { assignment_title: 'Set 5', requester_name: 'Bob' }).text).toBe('offered to help Bob with Set 5')
  })

  it('links thread and post activity', () => {
    expect(describeActivity('thread_joined', { thread_id: 4, thread_title: 'Calc II' })).toEqual({ text: 'joined the thread Calc II', to: '/threads/4' })
    expect(describeActivity('answer_marked_solution', { post_id: 9 }).to).toBe('/posts/9')
  })

  it('copes with missing data and unknown types', () => {
    expect(describeActivity('achieved_streak', null).text).toBe('reached a help streak')
    expect(describeActivity('achieved_streak', { current_streak: 5 }).text).toBe('reached a 5-day help streak')
    expect(describeActivity('badge_earned', {}).text).toBe('earned a badge')
    expect(describeActivity('something_new', { x: 1 }).text).toBe('was active')
  })
})

describe('due date conversion', () => {
  it('round-trips a server date through the datetime-local input', () => {
    const server = '2026-12-20T08:30:00'
    expect(fromLocalInput(toLocalInput(server))).toBe(new Date(`${server}Z`).toISOString())
  })

  it('is empty for a missing date', () => {
    expect(toLocalInput(undefined)).toBe('')
  })
})
