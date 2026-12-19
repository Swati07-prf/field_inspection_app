import { useCallback, useEffect, useState } from 'react'
import { ClipboardCheck, Plus, PlusCircle } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'
import PageHeader from '../components/PageHeader'
import { useSync } from '../offline/SyncContext'

const emptyTemplate = { name: '', description: '' }
const emptyQuestion = { prompt: '', question_type: 'text', options: '', required: true }

export default function TemplatesPage() {
  const { online } = useSync()
  const [templates, setTemplates] = useState([])
  const [form, setForm] = useState(emptyTemplate)
  const [question, setQuestion] = useState(emptyQuestion)
  const [selectedId, setSelectedId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/templates')
      setTemplates(data)
      if (!selectedId && data.length) setSelectedId(data[0].id)
      setError('')
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }, [selectedId])

  useEffect(() => { load() }, [load])
  const selected = templates.find((item) => item.id === selectedId)

  async function createTemplate(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const { data } = await api.post('/api/templates', form)
      setForm(emptyTemplate)
      setSelectedId(data.id)
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function addQuestion(event) {
    event.preventDefault()
    if (!selected) return
    const options = question.options.split('\n').map((option) => option.trim()).filter(Boolean)
    setBusy(true)
    try {
      await api.post(`/api/templates/${selected.id}/questions`, {
        prompt: question.prompt,
        question_type: question.question_type,
        options: question.question_type === 'choice' ? options : [],
        required: question.required,
        position: selected.questions.length,
      })
      setQuestion(emptyQuestion)
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive(template) {
    try {
      await api.patch(`/api/templates/${template.id}`, { is_active: !template.is_active })
      await load()
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    }
  }

  return (
    <>
      <PageHeader eyebrow="Configuration" title="Inspection forms" description="Build reusable checklists for assigned field work." />
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(310px,0.8fr)]">
        <section className="space-y-4">
          <div className="surface overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-bold text-slate-900">Available templates</h2>
              <p className="mt-1 text-[11px] text-slate-500">Questions are delivered to inspectors with each assignment.</p>
            </div>
            <div className="divide-y divide-slate-100">
              {templates.map((template) => (
                <button key={template.id} type="button" onClick={() => setSelectedId(template.id)} className={`flex w-full items-center gap-3 px-5 py-4 text-left ${selectedId === template.id ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}>
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700"><ClipboardCheck size={16} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-800">{template.name}</div>
                    <div className="mt-1 text-[11px] text-slate-500">{template.questions.length} questions · {template.is_active ? 'Active' : 'Inactive'}</div>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400">{selectedId === template.id ? 'Selected' : 'Open'}</span>
                </button>
              ))}
              {!templates.length && <div className="px-5 py-10 text-center text-xs text-slate-500">Create your first inspection form.</div>}
            </div>
          </div>
          {selected && (
            <div className="surface overflow-hidden">
              <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{selected.name}</h2>
                  <p className="mt-1 text-[11px] text-slate-500">{selected.description || 'No description'}</p>
                </div>
                <button type="button" onClick={() => toggleActive(selected)} className="btn-secondary !py-2 text-[11px]" disabled={!online}>
                  {selected.is_active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
              <ol className="divide-y divide-slate-100">
                {selected.questions.map((item, index) => (
                  <li key={item.id} className="flex items-start gap-3 px-5 py-3.5">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-500">{index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-800">{item.prompt}</div>
                      <div className="mt-1 text-[10px] capitalize text-slate-400">{item.question_type}{item.required ? ' · required' : ' · optional'}{item.options?.length ? ` · ${item.options.join(', ')}` : ''}</div>
                    </div>
                  </li>
                ))}
                {!selected.questions.length && <li className="px-5 py-8 text-center text-xs text-slate-500">No questions have been added.</li>}
              </ol>
            </div>
          )}
        </section>

        <section className="space-y-4">
          <form className="surface p-5" onSubmit={createTemplate}>
            <h2 className="text-sm font-bold text-slate-900">Create template</h2>
            <div className="mt-4 space-y-3">
              <input className="field text-xs" required minLength="2" maxLength="160" placeholder="Template name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              <textarea className="field min-h-20 resize-y text-xs" maxLength="4000" placeholder="Description (optional)" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
              <button type="submit" className="btn-primary w-full" disabled={busy || !online}><Plus size={15} />Create form</button>
            </div>
          </form>
          {selected && (
            <form className="surface p-5" onSubmit={addQuestion}>
              <h2 className="text-sm font-bold text-slate-900">Add checklist question</h2>
              <div className="mt-4 space-y-3">
                <textarea className="field min-h-20 resize-y text-xs" required minLength="2" maxLength="500" placeholder="Question or inspection checkpoint" value={question.prompt} onChange={(event) => setQuestion({ ...question, prompt: event.target.value })} />
                <select className="field text-xs" value={question.question_type} onChange={(event) => setQuestion({ ...question, question_type: event.target.value })}>
                  <option value="text">Text response</option>
                  <option value="boolean">Yes / No</option>
                  <option value="number">Number</option>
                  <option value="choice">Multiple choice</option>
                </select>
                {question.question_type === 'choice' && (
                  <textarea className="field min-h-20 resize-y text-xs" required placeholder={'One option per line'} value={question.options} onChange={(event) => setQuestion({ ...question, options: event.target.value })} />
                )}
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={question.required} onChange={(event) => setQuestion({ ...question, required: event.target.checked })} />
                  Response is required to submit
                </label>
                <button type="submit" className="btn-primary w-full" disabled={busy || !online}><PlusCircle size={15} />Add question</button>
              </div>
            </form>
          )}
        </section>
      </div>
    </>
  )
}
