import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { ReputationBadge, UserLink } from './public'

describe('UserLink', () => {
  it('links the avatar and name to the profile', () => {
    renderWithProviders(<UserLink user={{ name: 'Alice Codes', username: 'alice_codes', avatar: null }} />)
    const link = screen.getByRole('link', { name: 'Alice Codes' })
    expect(link).toHaveAttribute('href', '/u/alice_codes')
  })

  it('encodes the username in the URL', () => {
    renderWithProviders(<UserLink user={{ name: 'Odd Name', username: 'a/b c' }} />)
    expect(screen.getByRole('link', { name: 'Odd Name' })).toHaveAttribute('href', '/u/a%2Fb%20c')
  })

  it('shows the name without a link when the account has no username yet', () => {
    renderWithProviders(<UserLink user={{ name: 'Pending Pat', username: null }} />)
    expect(screen.getByText('Pending Pat')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('renders a neutral label for a missing author', () => {
    renderWithProviders(<UserLink user={null} />)
    expect(screen.getByText('Unknown user')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('can hide the avatar', () => {
    renderWithProviders(<UserLink user={{ name: 'Alice Codes', username: 'alice_codes' }} hideAvatar />)
    expect(screen.getByRole('link', { name: 'Alice Codes' })).toBeInTheDocument()
    expect(screen.queryByText('AC')).not.toBeInTheDocument()
  })
})

describe('ReputationBadge', () => {
  it('shows the level with an accessible label', () => {
    renderWithProviders(<ReputationBadge level="Expert" />)
    expect(screen.getByText('Expert')).toBeInTheDocument()
    expect(screen.getByText(/reputation level/i)).toBeInTheDocument()
  })

  it('shows a level it does not know as given', () => {
    renderWithProviders(<ReputationBadge level="Archmage" />)
    expect(screen.getByText('Archmage')).toBeInTheDocument()
  })

  it('renders nothing without a level', () => {
    const { container } = renderWithProviders(<ReputationBadge level={undefined} />)
    expect(container).toBeEmptyDOMElement()
  })
})
