import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

export function useStats(refreshKey, activo = true) {
  const [stats, setStats] = useState({ totalClients: 0, pendingOrders: 0, totalOrders: 0 })

  useEffect(() => {
    if (!activo) return
    let cancelled = false

    async function load() {
      const [clientsRes, pendingRes, ordersRes] = await Promise.all([
        supabase.from('clients').select('id', { count: 'exact', head: true }),
        supabase.from('orders').select('id', { count: 'exact', head: true }).in('status', ['Pendiente', 'En edición', 'Cola de impresión']),
        supabase.from('orders').select('id', { count: 'exact', head: true }),
      ])

      if (!cancelled) {
        setStats({
          totalClients: clientsRes.count ?? 0,
          pendingOrders: pendingRes.count ?? 0,
          totalOrders: ordersRes.count ?? 0,
        })
      }
    }

    load()
    return () => { cancelled = true }
  }, [refreshKey, activo])

  return stats
}
