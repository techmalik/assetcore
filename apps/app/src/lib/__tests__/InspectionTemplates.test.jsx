// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../db/inspections', () => ({
  listInspectionTemplates: vi.fn(),
  createInspectionTemplate: vi.fn(),
  updateInspectionTemplate: vi.fn(),
  deleteInspectionTemplate: vi.fn(),
  uploadTemplateProcedure: vi.fn(),
  removeTemplateProcedure: vi.fn(),
  ANSWER_STYLES: [['pass_fail', 'Pass / Fail / N/A'], ['yes_no', 'Yes / No / N/A']],
}))
vi.mock('../db/categories', () => ({ listCategories: vi.fn() }))
vi.mock('../db/files', () => ({ downloadFile: vi.fn() }))

import InspectionTemplates from '../../components/InspectionTemplates.jsx'
import { ConfirmProvider } from '../ConfirmContext'
import {
  listInspectionTemplates, createInspectionTemplate, updateInspectionTemplate, deleteInspectionTemplate,
  uploadTemplateProcedure, removeTemplateProcedure,
} from '../db/inspections'
import { listCategories } from '../db/categories'

const KINDS = [['safety', 'Safety'], ['condition', 'Condition']]
const EXISTING = { id: 't1', name: 'Pump walkdown', kind: 'safety', description: null, items: ['Guard in place', 'No leaks'], active: true }

function open(props = {}) {
  return render(<ConfirmProvider><InspectionTemplates kinds={KINDS} onClose={() => {}} {...props} /></ConfirmProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  listInspectionTemplates.mockResolvedValue([EXISTING])
  listCategories.mockResolvedValue([{ id: 'c-ups', name: 'UPS' }, { id: 'c-pump', name: 'Water Pump' }])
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
      answer_style: 'pass_fail', asset_category_ids: [],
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
      answer_style: 'pass_fail', asset_category_ids: [],
    }))
  })

  it('saves sections, a reading, Yes / No wording and the asset types', async () => {
    createInspectionTemplate.mockResolvedValue({ id: 't3' })
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('New checklist'))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'Earthing' } })
    fireEvent.change(screen.getByLabelText('Answered with'), { target: { value: 'yes_no' } })
    fireEvent.click(await screen.findByLabelText('UPS'))
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Area is clear' } })
    fireEvent.click(screen.getByText('Add section'))
    fireEvent.change(screen.getByLabelText('Section 2 heading'), { target: { value: 'Plant earthing' } })
    fireEvent.change(screen.getByLabelText('Item 2'), { target: { value: 'Resistance under 5 ohms' } })
    fireEvent.click(screen.getByLabelText('Add a reading to item 2'))
    fireEvent.change(screen.getByLabelText('Reading for item 2'), { target: { value: 'Ohms' } })
    fireEvent.click(screen.getByText('Create checklist'))
    await waitFor(() => expect(createInspectionTemplate).toHaveBeenCalledWith({
      name: 'Earthing', kind: 'condition', description: null, active: true, answer_style: 'yes_no', asset_category_ids: ['c-ups'],
      items: ['Area is clear', { item: 'Resistance under 5 ohms', section: 'Plant earthing', value_label: 'Ohms' }],
    }))
  })

  it('opens a sectioned checklist in its sections and keeps them on save', async () => {
    updateInspectionTemplate.mockResolvedValue({})
    listInspectionTemplates.mockResolvedValue([{
      ...EXISTING, answer_style: 'yes_no', asset_category_ids: ['c-pump', 'gone'],
      items: ['One', { item: 'Two', section: 'Burner' }, { item: 'Three', section: 'Burner' }, 'Four'],
    }])
    open()
    expect(await screen.findByText('Safety · 4 items · For Water Pump')).toBeTruthy()
    fireEvent.click(screen.getByText('Edit'))
    expect(screen.getByLabelText('Section 2 heading').value).toBe('Burner')
    expect(screen.getByLabelText('Item 4').value).toBe('Four')
    fireEvent.click(screen.getByText('Save changes'))
    await waitFor(() => expect(updateInspectionTemplate).toHaveBeenCalledWith('t1', {
      name: 'Pump walkdown', kind: 'safety', description: null, active: true, answer_style: 'yes_no',
      // The asset type deleted since ("gone") is dropped, not sent back.
      asset_category_ids: ['c-pump'],
      items: ['One', { item: 'Two', section: 'Burner' }, { item: 'Three', section: 'Burner' }, 'Four'],
    }))
  })

  it('attaches the procedure document after the checklist is saved', async () => {
    createInspectionTemplate.mockResolvedValue({ id: 't4' })
    uploadTemplateProcedure.mockResolvedValue({})
    open()
    await screen.findByText('Pump walkdown')
    fireEvent.click(screen.getByText('New checklist'))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'With procedure' } })
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'x' } })
    const doc = new File(['%PDF-1.4'], 'procedure.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Procedure document'), { target: { files: [doc] } })
    fireEvent.click(screen.getByText('Create checklist'))
    await waitFor(() => expect(uploadTemplateProcedure).toHaveBeenCalledWith('t4', doc))
    expect(removeTemplateProcedure).not.toHaveBeenCalled()
  })

  it('imports a checklist file, matching asset types by name and leaving a name in use alone', async () => {
    createInspectionTemplate
      .mockResolvedValueOnce({ id: 'n1' })
      .mockRejectedValueOnce(Object.assign(new Error('duplicate_name'), { code: 'duplicate_name', status: 409 }))
    uploadTemplateProcedure.mockResolvedValue({})
    open()
    await screen.findByText('Pump walkdown')
    const json = new File([JSON.stringify({ checklists: [
      { name: 'UPS inspection', kind: 'condition', answer_style: 'yes_no', asset_types: ['ups', 'Switchgear'], procedure_file: 'ups.docx', items: ['A', { item: 'B', section: 'S' }] },
      { name: 'Pump walkdown', items: ['A'] },
    ] })], 'checklists.json', { type: 'application/json' })
    const doc = new File(['PK'], 'ups.docx')
    fireEvent.change(screen.getByLabelText('Checklist file to import'), { target: { files: [json, doc] } })
    await waitFor(() => expect(createInspectionTemplate).toHaveBeenCalledTimes(2))
    expect(createInspectionTemplate).toHaveBeenNthCalledWith(1, {
      name: 'UPS inspection', kind: 'condition', description: null, active: true, answer_style: 'yes_no',
      asset_category_ids: ['c-ups'], items: ['A', { item: 'B', section: 'S' }],
    })
    await waitFor(() => expect(uploadTemplateProcedure).toHaveBeenCalledWith('n1', doc))
    const note = await screen.findByRole('status')
    expect(note.textContent).toContain('Added 1:UPS inspection')
    expect(note.textContent).toContain('the name is already in use:Pump walkdown')
    expect(note.textContent).toContain('UPS inspection: Switchgear')
    expect(note.textContent).not.toContain('Procedure document')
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
