import { useState } from 'react'
import { showDone, useToast } from '../../lib/ToastContext'
import { listDisciplines, createDiscipline, updateDiscipline, deleteDiscipline } from '../../lib/db/categories.js'
import { errorText } from '../../lib/errors'
import { useConfirm } from '../../lib/ConfirmContext'
import { useResource } from '../../lib/useResource'
import TableState from '../../components/TableState.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import NameCodeModal from './NameCodeModal.jsx'

// ── Categories Tab ────────────────────────────────────────────────────────────
// A Category is the unit that looks after an asset: Electrical, Mechanical,
// Instruments, Civil, Safety, Audit. Each asset type (the next tab) belongs to
// one, and a person's units on Users & Roles are these too, which is how
// inspection and maintenance notices reach the right team. Stored as
// "disciplines"; the table called categories holds the asset types.

export default function DisciplinesTab() {
  const toast = useToast()
  const ask = useConfirm()
  const { data: rows, loading, error, reload: load } = useResource(listDisciplines, [], { initial: [], keepPrevious: true })
  const [modal, setModal] = useState(null)

  async function remove(d) {
    const types = d.type_count ? ` Its ${d.type_count} asset type${d.type_count === 1 ? '' : 's'} will be kept, without a category.` : ''
    if (!(await ask(`Delete the category "${d.name}"?${types} This cannot be undone.`, { danger: true, confirmLabel: 'Delete' }))) return
    try { await deleteDiscipline(d.id); load() } catch (e) { toast.error(errorText(e)) }
  }

  return (
    <div style={{flex:1,overflowY:'auto',padding:'20px 24px'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:6}}>
        <div style={{fontSize:14,fontWeight:600,color:'var(--n800)'}}>Categories ({rows.length})</div>
        <button className="btn btn-primary" style={{height:32,padding:'0 14px',fontSize:13}} onClick={() => setModal('new')}>+ Add Category</button>
      </div>
      <p style={{fontSize:12,color:'var(--n500)',marginBottom:16,maxWidth:640,lineHeight:1.5}}>
        The unit an asset belongs to. Each asset type sits under one category, and the people in that unit are told about its inspections and maintenance.
      </p>
      <TableState
        loading={loading} error={error} onRetry={load}
        isEmpty={rows.length === 0}
        empty={<EmptyState title="No categories yet" body="Add the units that look after your assets, such as Electrical or Mechanical." />}
      >
        <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:6,overflow:'hidden',maxWidth:640}}>
          {rows.map((d, i) => (
            <div key={d.id} style={{display:'flex',alignItems:'center',padding:'11px 14px',borderBottom:i<rows.length-1?'var(--bdr)':'none'}}>
              {d.code && <span style={{fontFamily:'var(--ff-m)',fontSize:11,fontWeight:600,color:'var(--b600)',background:'var(--b50)',border:'1px solid var(--b200)',borderRadius:3,padding:'1px 7px',marginRight:12,flexShrink:0}}>{d.code}</span>}
              <span style={{flex:1,fontSize:13,color:'var(--n900)'}}>{d.name}</span>
              <span style={{fontSize:11.5,color:'var(--n500)',marginRight:14,whiteSpace:'nowrap'}}>{d.type_count} asset type{d.type_count === 1 ? '' : 's'}</span>
              <div style={{display:'flex',gap:6}}>
                <button onClick={() => setModal(d)} className="row-action" style={{padding:'3px 8px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--n600)',cursor:'pointer'}}>Edit</button>
                <button onClick={() => remove(d)} className="row-action" style={{padding:'3px 8px',border:'1px solid var(--srbr)',borderRadius:3,background:'var(--srb)',fontSize:11,color:'var(--srt)',cursor:'pointer'}}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      </TableState>
      {modal && (
        <NameCodeModal
          title={modal === 'new' ? 'Add Category' : 'Edit Category'}
          record={modal === 'new' ? null : modal}
          name={{ label: 'Category Name', placeholder: 'e.g. Electrical' }}
          code={{ label: 'Short Code', placeholder: 'e.g. ELE' }}
          save={async (form) => { if (modal !== 'new') return updateDiscipline(modal.id, form); const made = await createDiscipline(form); showDone('Category created'); return made }}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load() }}
        />
      )}
    </div>
  )
}
