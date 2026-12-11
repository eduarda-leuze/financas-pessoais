import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from './AuthContext'
import { getDefaultCategories } from '../lib/categorizer'
import { getCurrentMonthYear, isOverdue } from '../lib/utils'
import type { Category, Transaction } from '../types'

interface AppContextType {
  categories: Category[]
  transactions: Transaction[]
  currentMonth: number
  currentYear: number
  setCurrentMonth: (m: number) => void
  setCurrentYear: (y: number) => void
  loadTransactions: () => Promise<void>
  loadCategories: () => Promise<void>
  addCategory: (cat: Omit<Category, 'id' | 'user_id' | 'created_at'>) => Promise<Category | null>
  addTransaction: (t: Omit<Transaction, 'id' | 'user_id' | 'created_at'>) => Promise<void>
  bulkImport: (rows: Omit<Transaction, 'id' | 'user_id' | 'created_at'>[]) => Promise<{ count: number; error?: string }>
  updateTransaction: (id: string, t: Partial<Transaction>) => Promise<void>
  deleteTransaction: (id: string) => Promise<void>
  markAsPaid: (id: string) => Promise<void>
  loading: boolean
}

const AppContext = createContext<AppContextType>({} as AppContextType)

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const { month, year } = getCurrentMonthYear()
  const [categories, setCategories] = useState<Category[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [currentMonth, setCurrentMonth] = useState(month)
  const [currentYear, setCurrentYear] = useState(year)
  const [loading, setLoading] = useState(false)

  const loadCategories = useCallback(async () => {
    if (!user) return
    const { data } = await supabase
      .from('categories')
      .select('*')
      .eq('user_id', user.id)
      .order('name')

    if (data && data.length > 0) {
      // Ensure at least one savings category exists for existing users
      const hasSavings = data.some(c => c.type === 'savings')
      if (!hasSavings) {
        const { data: inserted } = await supabase
          .from('categories')
          .insert({ user_id: user.id, name: 'POUPANÇA', type: 'savings', color: '#3b82f6', icon: '🐷', keywords: [] })
          .select()
          .single()
        if (inserted) setCategories([...data, inserted])
        else setCategories(data)
      } else {
        setCategories(data)
      }
    } else {
      // Seed default categories for new user
      const defaults = getDefaultCategories(user.id)
      const { data: inserted } = await supabase
        .from('categories')
        .insert(defaults)
        .select()
      if (inserted) setCategories(inserted)
    }
  }, [user])

  const loadTransactions = useCallback(async () => {
    if (!user) return
    setLoading(true)
    const { data } = await supabase
      .from('transactions')
      .select('*, category:categories(*)')
      .eq('user_id', user.id)
      .eq('month', currentMonth)
      .eq('year', currentYear)
      .order('due_date', { ascending: true })

    if (data) {
      // Auto-update overdue status
      const updated = data.map((t: Transaction) => ({
        ...t,
        status: t.status !== 'paid' && t.due_date && isOverdue(t.due_date, t.status)
          ? 'overdue' as const
          : t.status,
      }))
      setTransactions(updated)
    }
    setLoading(false)
  }, [user, currentMonth, currentYear])

  useEffect(() => {
    if (user) {
      loadCategories()
    }
  }, [user, loadCategories])

  useEffect(() => {
    if (user) {
      loadTransactions()
    }
  }, [user, currentMonth, currentYear, loadTransactions])

  const addCategory = async (cat: Omit<Category, 'id' | 'user_id' | 'created_at'>): Promise<Category | null> => {
    if (!user) return null
    const { data } = await supabase.from('categories').insert({ ...cat, user_id: user.id }).select().single()
    await loadCategories()
    return data
  }

  const addTransaction = async (t: Omit<Transaction, 'id' | 'user_id' | 'created_at'>) => {
    if (!user) return
    await supabase.from('transactions').insert({ ...t, user_id: user.id })
    await loadTransactions()
  }

  const updateTransaction = async (id: string, t: Partial<Transaction>) => {
    await supabase.from('transactions').update(t).eq('id', id)
    await loadTransactions()
  }

  const deleteTransaction = async (id: string) => {
    await supabase.from('transactions').delete().eq('id', id)
    await loadTransactions()
  }

  const bulkImport = async (rows: Omit<Transaction, 'id' | 'user_id' | 'created_at'>[]) => {
    if (!user) return { count: 0, error: 'Não autenticado' }
    const payload = rows.map(r => ({ ...r, user_id: user.id }))
    // insert in batches of 500
    let count = 0
    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await supabase.from('transactions').insert(payload.slice(i, i + 500))
      if (error) return { count, error: error.message }
      count += Math.min(500, payload.length - i)
    }
    await loadTransactions()
    return { count }
  }

  const markAsPaid = async (id: string) => {
    const today = new Date().toISOString().split('T')[0]
    await supabase.from('transactions').update({
      status: 'paid',
      paid_date: today,
    }).eq('id', id)
    await loadTransactions()
  }

  return (
    <AppContext.Provider value={{
      categories, transactions, currentMonth, currentYear,
      setCurrentMonth, setCurrentYear,
      loadTransactions, loadCategories, addCategory,
      addTransaction, bulkImport, updateTransaction, deleteTransaction, markAsPaid,
      loading,
    }}>
      {children}
    </AppContext.Provider>
  )
}

export const useApp = () => useContext(AppContext)
