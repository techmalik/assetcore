// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'

// The setup wizard could not be finished: a site or category that already
// existed stopped it with "That name is already in use", every retry sent the
// same names again, and after a run that did succeed the dashboard sent the
// owner straight back to the wizard.

const nav = vi.fn()
const refreshOrg = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../AuthContext', () => ({ useAuth: () => ({ org: { name: 'Test Org' }, orgId: 'org-1', roleKey: 'owner', refreshOrg }) }))
vi.mock('../db/org', () => ({ updateOrg: vi.fn() }))
vi.mock('../db/sites', () => ({ createSite: vi.fn() }))
vi.mock('../db/categories', () => ({ createCategory: vi.fn() }))

import Onboarding from '../../pages/Onboarding.jsx'
import { updateOrg } from '../db/org'
import { createSite } from '../db/sites'
import { createCategory } from '../db/categories'

const duplicate = () => Object.assign(new Error('duplicate_name'), { code: 'duplicate_name' })

function reachLastStep() {
  render(<Onboarding />)
  fireEvent.click(screen.getByText(/Let's get started/))
  fireEvent.change(screen.getByPlaceholderText('e.g. Lagos DS-04'), { target: { value: 'Lagos DS-04' } })
  fireEvent.change(screen.getByPlaceholderText('LAG-DS04'), { target: { value: 'LAG-DS04' } })
  fireEvent.change(screen.getByPlaceholderText('e.g. Lagos, Delta, Rivers'), { target: { value: 'Lagos' } })
  fireEvent.click(screen.getByText('Add site'))
  fireEvent.click(screen.getByText(/Continue/))
}

beforeEach(() => {
  vi.clearAllMocks()
  createSite.mockResolvedValue({})
  createCategory.mockResolvedValue({})
  updateOrg.mockResolvedValue({})
  refreshOrg.mockResolvedValue({ settings: { onboarded: true } })
})
afterEach(cleanup)

describe('finishing the setup wizard', () => {
  it('finishes when a site and a category already exist', async () => {
    createSite.mockRejectedValue(duplicate())
    createCategory.mockRejectedValueOnce(duplicate())
    reachLastStep()
    fireEvent.click(screen.getByText(/Go to dashboard/))
    await waitFor(() => expect(nav).toHaveBeenCalledWith('/dashboard', { replace: true }))
    expect(updateOrg).toHaveBeenCalledWith({ settings: { onboarded: true } })
    expect(screen.queryByText('That name is already in use.')).toBeNull()
  })

  it('tells the app setup is done before going to the dashboard', async () => {
    reachLastStep()
    fireEvent.click(screen.getByText(/Go to dashboard/))
    await waitFor(() => expect(nav).toHaveBeenCalled())
    expect(refreshOrg.mock.invocationCallOrder[0]).toBeLessThan(nav.mock.invocationCallOrder[0])
  })

  it('still stops and says so for any other failure', async () => {
    createSite.mockRejectedValue(Object.assign(new Error('forbidden'), { code: 'forbidden' }))
    reachLastStep()
    fireEvent.click(screen.getByText(/Go to dashboard/))
    await waitFor(() => expect(screen.getByText(/Go to dashboard/).disabled).toBe(false))
    expect(nav).not.toHaveBeenCalled()
    expect(updateOrg).not.toHaveBeenCalled()
  })
})
