// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../db/inspections', () => ({
  listInspectionTemplates: vi.fn(),
  createInspectionTemplate: vi.fn(),
  updateInspectionTemplate: vi.fn(),
  deleteInspectionTemplate: vi.fn(),
}))

import InspectionTemplates from '../../components/InspectionTemplates.jsx'
import { ConfirmProvider } from '../ConfirmContext'
import {
  listInspectionTemplates, createInspectionTemplate, updateInspectionTemplate, deleteInspectionTemplate,
} from '../db/inspections'

const KINDS = [['safety', 'Safety'], ['condition', 'Condition']]
const EXISTING = { id: 't1', name: 'Pump walkdown', kind: 'safety', description: null, items: ['Guard in place', 'No leaks'], active: true }

function open(props = {}) {
  return render(<ConfirmProvider><InspectionTemplates kinds={KINDS} onClose={() => {}} {...props} /></ConfirmProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  listInspectionTemplates.mockResolvedValue([EXISTING])
})
afterEach(cleanup)

describe('InspectionTemplates', () => {
  it('lists checklists, inactive ones included, with type and item count', async () => {
    open()
    expect(await screen.findByText('Pump walkdown')).toBeTruthy()
    expect(screen.getByText('Safety · 2 items')).toBeTruthy()
    expect(listInspectionTemplates).toHaveBeenCalledWith({ include_inactive: true })
  })

  it('creates a checklist from the typed items, dropping blank rows', async () => {
    createInspectionTemplate.mockResolvedValue({ id: 't2' })
    const onChanged = vi.fn()
    open({ onChanged })
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('New checklist'))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: ' Valve walkdown ' } })
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Flange bolts' } })
    fireEvent.click(screen.getByText('Add item'))
    fireEvent.click(screen.getByText('Add item'))
    fireEvent.change(screen.getByLabelText('Item 3'), { target: { value: 'No leaks' } })
    fireEvent.click(screen.getByText('Create checklist'))
    await waitFor(() => expect(createInspectionTemplate).toHaveBeenCalledWith({
      name: 'Valve walkdown', kind: 'condition', description: null, items: ['Flange bolts', 'No leaks'], active: true,
    }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('refuses to save without a name or without an item', async () => {
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('New checklist'))
    fireEvent.click(screen.getByText('Create checklist'))
    expect(screen.getByRole('alert').textContent).toBe('Name is required.')
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Empty one' } })
    fireEvent.click(screen.getByText('Create checklist'))
    expect(screen.getByRole('alert').textContent).toBe('Add at least one item to check.')
    expect(createInspectionTemplate).not.toHaveBeenCalled()
  })

  it('shows the plain sentence when the name is already in use', async () => {
    createInspectionTemplate.mockRejectedValue(Object.assign(new Error('duplicate_name'), { code: 'duplicate_name', status: 409 }))
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('New checklist'))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Pump walkdown' } })
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'x' } })
    fireEvent.click(screen.getByText('Create checklist'))
    expect((await screen.findByRole('alert')).textContent).toBe('That name is already in use.')
  })

  it('edits an existing checklist', async () => {
    updateInspectionTemplate.mockResolvedValue({})
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('Edit'))
    expect(screen.getByLabelText('Item 2').value).toBe('No leaks')
    fireEvent.click(screen.getByLabelText('Remove item 1'))
    fireEvent.click(screen.getByText('Save changes'))
    await waitFor(() => expect(updateInspectionTemplate).toHaveBeenCalledWith('t1', {
      name: 'Pump walkdown', kind: 'safety', description: null, items: ['No leaks'], active: true,
    }))
  })

  it('deletes only after the question is confirmed', async () => {
    deleteInspectionTemplate.mockResolvedValue()
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('Delete'))
    expect(screen.getByText('Delete this checklist? Inspections already raised from it keep their copy.')).toBeTruthy()
    expect(deleteInspectionTemplate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Cancel'))
    fireEvent.click(screen.getByText('Delete'))
    fireEvent.click(screen.getAllByText('Delete').at(-1))
    await waitFor(() => expect(deleteInspectionTemplate).toHaveBeenCalledWith('t1'))
  })
})
