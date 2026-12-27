import * as React from 'react'
import { AlertCircle, Edit, Loader2, Plus, Trash2, Percent } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { api } from '@/lib/api'

interface ProfitTier {
  id: string
  minAmount: number
  maxAmount: number | null
  rate: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

type TierForm = Pick<ProfitTier, 'minAmount' | 'maxAmount' | 'rate' | 'isActive'>

const emptyForm: TierForm = { minAmount: 0, maxAmount: null, rate: 0.15, isActive: true }

export const AdminProfitTiers: React.FC = () => {
  const { toast } = useToast()
  const [tiers, setTiers] = React.useState<ProfitTier[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [modalOpen, setModalOpen] = React.useState(false)
  const [editingTier, setEditingTier] = React.useState<ProfitTier | null>(null)
  const [form, setForm] = React.useState<TierForm>(emptyForm)
  const [saving, setSaving] = React.useState(false)
  const [deletingTier, setDeletingTier] = React.useState<ProfitTier | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const loadTiers = React.useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const data = await api.get<{ tiers: ProfitTier[] }>('/admin/profit-tiers')
      setTiers(data.tiers || [])
    } catch (err: any) {
      setError(err.message || 'Unable to load profit tiers.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => { loadTiers() }, [loadTiers])

  const percent = (rate: number) => `${(rate * 100).toFixed(0)}%`

  const openForm = (tier?: ProfitTier) => {
    setEditingTier(tier || null)
    if (tier) {
      setForm({ minAmount: tier.minAmount, maxAmount: tier.maxAmount ?? null, rate: tier.rate, isActive: tier.isActive })
    } else {
      setForm(emptyForm)
    }
    setModalOpen(true)
  }

  const closeForm = () => {
    if (!saving) setModalOpen(false)
  }

  const updateForm = (field: keyof TierForm, value: string | boolean | number | null) => setForm((current) => ({ ...current, [field]: value }))

  const saveTier = async (event: React.FormEvent) => {
    event.preventDefault()
    if (form.rate < 0 || form.rate > 1) {
      toast({ variant: 'error', title: 'Invalid rate', description: 'Rate must be between 0 and 1 (e.g. 0.15 for 15%).' })
      return
    }
    if (form.maxAmount !== null && Number(form.maxAmount) <= form.minAmount) {
      toast({ variant: 'error', title: 'Invalid range', description: 'maxAmount must be greater than minAmount.' })
      return
    }
    try {
      setSaving(true)
      const payload = {
        minAmount: Number(form.minAmount),
        maxAmount: form.maxAmount === null ? null : Number(form.maxAmount),
        rate: Number(form.rate),
        isActive: form.isActive,
      }
      if (editingTier) {
        await api.patch(`/admin/profit-tiers/${editingTier.id}`, payload)
      } else {
        await api.post('/admin/profit-tiers', payload)
      }
      toast({ variant: 'success', title: editingTier ? 'Tier updated' : 'Tier added', description: 'Order profit will use the updated rate on the next page load.' })
      setModalOpen(false)
      await loadTiers()
    } catch (err: any) {
      toast({ variant: 'error', title: 'Could not save tier', description: err.message || 'Please try again.' })
    } finally {
      setSaving(false)
    }
  }

  const toggleTier = async (tier: ProfitTier) => {
    try {
      await api.patch(`/admin/profit-tiers/${tier.id}`, { ...tier, isActive: !tier.isActive })
      await loadTiers()
    } catch (err: any) {
      toast({ variant: 'error', title: 'Could not update tier', description: err.message || 'Please try again.' })
    }
  }

  const deleteTier = async () => {
    if (!deletingTier) return
    try {
      setDeleting(true)
      await api.delete(`/admin/profit-tiers/${deletingTier.id}`)
      toast({ variant: 'success', title: 'Tier deleted' })
      setDeletingTier(null)
      await loadTiers()
    } catch (err: any) {
      toast({ variant: 'error', title: 'Could not delete tier', description: err.message || 'Please try again.' })
    } finally {
      setDeleting(false)
    }
  }

  const maxDisplay = (t: ProfitTier) => t.maxAmount === null ? '& above' : `– ${t.maxAmount.toLocaleString()}`

  if (loading) return <div className="flex h-96 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
  if (error) return <div className="flex h-96 flex-col items-center justify-center"><AlertCircle className="mb-3 h-12 w-12 text-destructive" /><p className="font-semibold">Failed to load profit tiers</p><p className="mt-1 text-sm text-muted-foreground">{error}</p><Button className="mt-4" onClick={loadTiers}>Try again</Button></div>

  return <div className="space-y-6">
    <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
      <div>
        <h1 className="font-display text-2xl font-bold lg:text-3xl">Profit Tiers</h1>
        <p className="mt-1 text-muted-foreground">Set the marketplace profit rate applied to order totals by amount range. Changes apply to order pages on next load.</p>
      </div>
      <Button size="lg" onClick={() => openForm()}><Plus className="h-4 w-4" />Add tier</Button>
    </div>

    {tiers.length === 0 ? <Card><CardContent className="p-12 text-center"><Percent className="mx-auto h-10 w-10 text-muted-foreground" /><p className="mt-4 font-semibold">No profit tiers configured</p><p className="mt-1 text-sm text-muted-foreground">Add a tier to start defining profit rates by order-total range.</p><Button className="mt-5" onClick={() => openForm()}><Plus className="h-4 w-4" />Add tier</Button></CardContent></Card> :
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{tiers.map((tier) => <Card key={tier.id}><CardContent className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{percent(tier.rate)} profit</h2><Badge variant={tier.isActive ? 'success' : 'outline'} size="sm" dot>{tier.isActive ? 'Active' : 'Disabled'}</Badge></div><p className="mt-1 text-sm text-muted-foreground">${tier.minAmount.toLocaleString()}{maxDisplay(tier)}</p></div><div className="flex shrink-0 gap-1"><Button aria-label={`Edit tier`} title="Edit tier" variant="ghost" size="icon" onClick={() => openForm(tier)}><Edit className="h-4 w-4" /></Button><Button aria-label={`Delete tier`} title="Delete tier" variant="ghost" size="icon" className="text-destructive hover:text-destructive" onClick={() => setDeletingTier(tier)}><Trash2 className="h-4 w-4" /></Button></div></div><div className="mt-4 rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Active range</p><p className="mt-1 font-mono text-xs">${tier.minAmount.toLocaleString()}{maxDisplay(tier)}</p></div><div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4"><span className="text-xs text-muted-foreground">Profit rate</span><button type="button" role="switch" aria-checked={tier.isActive} onClick={() => toggleTier(tier)} className={`relative h-6 w-11 rounded-full transition-colors ${tier.isActive ? 'bg-primary' : 'bg-muted-foreground/30'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${tier.isActive ? 'translate-x-5' : 'translate-x-0.5'}`} /></button></div></CardContent></Card>)}</div>}

    <Modal isOpen={modalOpen} onClose={closeForm} title={editingTier ? 'Edit tier' : 'Add tier'} description="Ranges should not overlap. Leave maxAmount empty for an open-ended top tier." size="md">
      <form id="tier-form" className="space-y-4" onSubmit={saveTier}>
        <div><label className="mb-1.5 block text-sm font-medium">From (min amount)</label><Input type="number" value={String(form.minAmount)} onChange={(event) => updateForm('minAmount', Number(event.target.value) || 0)} placeholder="0" /></div>
        <div><label className="mb-1.5 block text-sm font-medium">To (max amount)</label><Input type="number" value={form.maxAmount === null ? '' : String(form.maxAmount)} onChange={(event) => updateForm('maxAmount', event.target.value === '' ? null : Number(event.target.value))} placeholder="Leave empty for open-ended" /></div>
        <div><label className="mb-1.5 block text-sm font-medium">Profit rate</label><Input type="number" step="0.01" min="0" max="1" value={String(form.rate)} onChange={(event) => updateForm('rate', Number(event.target.value))} placeholder="0.15" /></div>
        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border p-3"><span><span className="block text-sm font-medium">Active</span><span className="text-xs text-muted-foreground">Inactive tiers are skipped in calculation.</span></span><input type="checkbox" className="h-4 w-4" checked={form.isActive} onChange={(event) => updateForm('isActive', event.target.checked)} /></label>
      </form>
      <div className="mt-6 flex justify-end gap-3"><Button variant="outline" onClick={closeForm} disabled={saving}>Cancel</Button><Button type="submit" form="tier-form" isLoading={saving}>{editingTier ? 'Save changes' : 'Add tier'}</Button></div>
    </Modal>
    <ConfirmDialog isOpen={!!deletingTier} title="Delete tier?" description="Orders will fall back to the next matching tier or the default rate." confirmText="Delete" variant="danger" isLoading={deleting} onCancel={() => !deleting && setDeletingTier(null)} onConfirm={deleteTier} />
  </div>
}
