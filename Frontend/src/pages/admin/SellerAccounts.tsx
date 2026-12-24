import * as React from 'react'
import { AlertCircle, ArrowDownRight, ArrowUpRight, CheckCircle2, Loader2, Search, Store, Wallet } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardContent } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'

type BalanceAction = 'ADD' | 'DEDUCT'

interface SellerWalletAccount {
  sellerId: string
  storeName: string
  status: string
  userId: string
  user: {
    id: string
    email: string
    firstName: string | null
    lastName: string | null
    role: string
  }
  hasWallet: boolean
  wallet: {
    id: string
    balance: number
    currency: string
    isActive: boolean
  }
}

interface SellerWalletList {
  sellers: SellerWalletAccount[]
  total: number
}

const statusVariant = (status: string): 'success' | 'default' | 'destructive' | 'warning' => {
  if (status === 'APPROVED') return 'success'
  if (status === 'SUSPENDED') return 'warning'
  if (status === 'REJECTED') return 'destructive'
  return 'default'
}

export const AdminSellerAccounts: React.FC = () => {
  const { toast } = useToast()
  const [sellers, setSellers] = React.useState<SellerWalletAccount[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [search, setSearch] = React.useState('')
  const [selected, setSelected] = React.useState<SellerWalletAccount | null>(null)
  const [action, setAction] = React.useState<BalanceAction>('ADD')
  const [amount, setAmount] = React.useState('')
  const [reason, setReason] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  const loadSellers = React.useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await api.get<SellerWalletList>('/admin/sellers/wallets')
      setSellers(res.sellers || [])
    } catch (err: any) {
      setError(err.message || 'Unable to load seller accounts.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => { loadSellers() }, [loadSellers])

  const openAdjust = (seller: SellerWalletAccount, nextAction: BalanceAction) => {
    setSelected(seller)
    setAction(nextAction)
    setAmount('')
    setReason('')
  }

  const closeAdjust = () => {
    if (!saving) setSelected(null)
  }

  const submitAdjust = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected) return
    const numericAmount = Number(amount)
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast({ variant: 'error', title: 'Invalid amount', description: 'Enter an amount greater than zero.' })
      return
    }
    if (action === 'DEDUCT' && numericAmount > selected.wallet.balance) {
      toast({
        variant: 'error',
        title: 'Insufficient balance',
        description: `Available balance is ${formatCurrency(selected.wallet.balance)}.`,
      })
      return
    }
    if (reason.trim().length < 3) {
      toast({ variant: 'error', title: 'Reason required', description: 'Provide a reason of at least 3 characters.' })
      return
    }

    try {
      setSaving(true)
      await api.post(`/admin/sellers/${selected.sellerId}/wallet/adjust`, {
        action,
        amount: numericAmount,
        reason: reason.trim(),
      })
      toast({
        variant: 'success',
        title: 'Balance updated',
        description: `${formatCurrency(numericAmount)} ${action === 'ADD' ? 'added to' : 'deducted from'} ${selected.storeName}.`,
      })
      setSelected(null)
      await loadSellers()
    } catch (err: any) {
      toast({ variant: 'error', title: 'Adjustment failed', description: err.message || 'Please try again.' })
    } finally {
      setSaving(false)
    }
  }

  const query = search.trim().toLowerCase()
  const filtered = query
    ? sellers.filter((seller) =>
        `${seller.storeName} ${seller.user.email}`.toLowerCase().includes(query),
      )
    : sellers
  const totalBalance = sellers.reduce((sum, seller) => sum + seller.wallet.balance, 0)
  const walletCount = sellers.filter((seller) => seller.hasWallet).length

  if (loading) {
    return <div className="flex h-96 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
  }

  if (error) {
    return (
      <div className="flex h-96 flex-col items-center justify-center">
        <AlertCircle className="mb-3 h-12 w-12 text-destructive" />
        <p className="font-semibold">Failed to load seller accounts</p>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <Button className="mt-4" onClick={loadSellers}>Try again</Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold lg:text-3xl">Seller Accounts</h1>
        <p className="mt-1 text-muted-foreground">Verify seller wallets and add or deduct balance from seller accounts.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-sm text-muted-foreground">Sellers</p><p className="mt-1 text-3xl font-bold">{sellers.length}</p></div><Store className="h-8 w-8 text-primary" /></CardContent></Card>
        <Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-sm text-muted-foreground">Wallets provisioned</p><p className="mt-1 text-3xl font-bold">{walletCount}</p></div><CheckCircle2 className="h-8 w-8 text-success" /></CardContent></Card>
        <Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-sm text-muted-foreground">Total seller balance</p><p className="mt-1 text-3xl font-bold">{formatCurrency(totalBalance)}</p></div><Wallet className="h-8 w-8 text-success" /></CardContent></Card>
      </div>

      <div className="max-w-md">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by store name or email"
          leftIcon={<Search className="h-4 w-4" />}
        />
      </div>

      {filtered.length === 0 ? (
        <Card><CardContent className="p-12 text-center"><Store className="mx-auto h-10 w-10 text-muted-foreground" /><p className="mt-4 font-semibold">No seller accounts found</p><p className="mt-1 text-sm text-muted-foreground">Approved sellers appear here with their wallet balance.</p></CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-border bg-muted/50">
                  <tr>
                    <th className="p-4 text-left text-sm font-semibold">Store</th>
                    <th className="p-4 text-left text-sm font-semibold">Account</th>
                    <th className="p-4 text-left text-sm font-semibold">Status</th>
                    <th className="p-4 text-left text-sm font-semibold">Wallet</th>
                    <th className="p-4 text-right text-sm font-semibold">Balance</th>
                    <th className="p-4 text-right text-sm font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((seller) => (
                    <tr key={seller.sellerId} className="border-b border-border hover:bg-muted/30">
                      <td className="p-4"><p className="text-sm font-medium">{seller.storeName}</p></td>
                      <td className="p-4"><p className="text-sm">{seller.user.email}</p></td>
                      <td className="p-4"><Badge variant={statusVariant(seller.status)} size="sm">{seller.status}</Badge></td>
                      <td className="p-4">
                        <Badge variant={seller.wallet.isActive ? 'success' : 'secondary'} size="sm" dot>
                          {seller.wallet.isActive ? (seller.hasWallet ? 'Active' : 'Created') : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="p-4 text-right text-sm font-bold">{formatCurrency(seller.wallet.balance, seller.wallet.currency as 'USD' | 'EUR' | 'GBP' | 'JPY')}</td>
                      <td className="p-4">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="outline" onClick={() => openAdjust(seller, 'ADD')} disabled={!seller.wallet.isActive}>
                            <ArrowUpRight className="mr-1 h-4 w-4" />Add
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => openAdjust(seller, 'DEDUCT')} disabled={!seller.wallet.isActive || seller.wallet.balance <= 0}>
                            <ArrowDownRight className="mr-1 h-4 w-4" />Deduct
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Modal
        isOpen={!!selected}
        onClose={closeAdjust}
        title={action === 'ADD' ? 'Add seller balance' : 'Deduct seller balance'}
        description={selected ? `${selected.storeName} — current balance ${formatCurrency(selected.wallet.balance)}` : undefined}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={closeAdjust} disabled={saving}>Cancel</Button>
            <Button type="submit" form="seller-balance-form" isLoading={saving} variant={action === 'DEDUCT' ? 'destructive' : 'primary'}>
              {action === 'ADD' ? 'Add balance' : 'Deduct balance'}
            </Button>
          </>
        }
      >
        <form id="seller-balance-form" className="space-y-4" onSubmit={submitAdjust}>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Action</label>
            <Select value={action} onChange={(event) => setAction(event.target.value as BalanceAction)}>
              <option value="ADD">Add balance</option>
              <option value="DEDUCT">Deduct balance</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Amount ({selected?.wallet.currency || 'USD'})</label>
            <Input
              type="number"
              min="0.01"
              step="0.01"
              max={action === 'DEDUCT' ? selected?.wallet.balance : undefined}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Reason</label>
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Reason for this adjustment"
              minLength={3}
              maxLength={500}
              required
            />
          </div>
        </form>
      </Modal>
    </div>
  )
}

export default AdminSellerAccounts
