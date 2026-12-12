import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { pesos } from '../lib/utilidades'

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

// Reportes (admin): cuánto se dio en descuentos por mes y a quién.
// Se cuenta por la fecha del pedido; los cancelados no cuentan.
// Si la migración de descuentos no está, no se muestra.
export default function ReporteDescuentos({ className }) {
  const [filas, setFilas] = useState(null)
  const hoy = new Date()
  const [mes, setMes] = useState(`${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`)

  useEffect(() => {
    supabase.from('orders')
      .select('order_number, date, status, descuento, descuento_motivo, clients(name)')
      .gt('descuento', 0)
      .neq('status', 'Cancelado')
      .order('date', { ascending: false })
      .limit(1000)
      .then(({ data, error }) => setFilas(error ? false : data ?? []))
  }, [])

  const meses = useMemo(() => [...new Set((filas || []).map((f) => (f.date ?? '').slice(0, 7)).filter(Boolean).concat(mes))].sort().reverse(), [filas, mes])
  const delMes = useMemo(() => (filas || []).filter((f) => (f.date ?? '').startsWith(mes)), [filas, mes])
  const porCliente = useMemo(() => {
    const m = {}
    for (const f of delMes) {
      const k = f.clients?.name ?? 'Sin cliente'
      m[k] ??= { cliente: k, total: 0, pedidos: [] }
      m[k].total += Number(f.descuento)
      m[k].pedidos.push(f)
    }
    return Object.values(m).sort((a, b) => b.total - a.total)
  }, [delMes])
  const total = delMes.reduce((s, f) => s + Number(f.descuento), 0)

  if (filas === false) return null
  const nombreMes = (k) => { const [a, m] = k.split('-'); return `${MESES[Number(m) - 1]} ${a}` }

  return (
    <section className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-semibold">Descuentos dados</h2>
          <p className="text-xs text-slate-400">{delMes.length} pedidos · <b className="text-violet-300">{pesos(total)}</b> en {nombreMes(mes)}</p>
        </div>
        <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes"
          className="px-2 py-1.5 rounded-lg bg-panel-bg border border-panel-border text-sm">
          {meses.map((k) => <option key={k} value={k}>{nombreMes(k)}</option>)}
        </select>
      </div>
      {filas === null ? <p className="text-sm text-slate-500">Cargando...</p> : (
        <ul className="divide-y divide-panel-border/60 text-sm">
          {porCliente.length === 0 && <li className="py-2 text-slate-500">Sin descuentos este mes.</li>}
          {porCliente.map((c) => (
            <li key={c.cliente} className="py-2">
              <div className="flex items-center gap-3">
                <span className="font-medium">{c.cliente}</span>
                <span className="ml-auto font-semibold text-violet-300">{pesos(c.total)}</span>
              </div>
              <div className="text-xs text-slate-500">
                {c.pedidos.map((p) => `#${p.order_number} ${pesos(p.descuento)} (${p.descuento_motivo ?? '—'})`).join(' · ')}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
