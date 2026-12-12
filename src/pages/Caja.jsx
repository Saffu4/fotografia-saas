import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import Layout from '../components/Layout'
import PedidoDetalleModal from '../components/PedidoDetalleModal'
import { ESTADO_BADGE, ESTADOS_ACTIVOS, categoriaDe } from '../lib/constantes'
import { limpiarBusqueda, useDebounce, pesos } from '../lib/utilidades'
import { buscarClientes } from '../lib/datos'
import { useRol } from '../lib/rol'
import { avisar, confirmar } from '../components/Avisos'
import { enviarACaja, haceCuanto } from '../lib/pedidos'
import { medioActivo, sumarPorMedio, MEDIOS } from '../lib/pagos'

// Caja (caja y admin): pedidos por cobrar, registrar el abono y enviar el
// recibo por WhatsApp.
// Entregas (empleados y operador de impresión y corte): muestra en grande si
// el cliente ya pagó. Si debe, hay que mandarlo a caja; la base de datos no
// deja marcar como Entregado un pedido con saldo (paso 4).

const PAGE_SIZE = 20
const REFRESCO_MS = 20000

const FILTROS = {
  cobrar: { label: 'Por cobrar', aplicar: (q) => q.gt('balance', 0).neq('status', 'Cancelado') },
  entregar: { label: 'Por entregar', aplicar: (q) => q.in('status', ESTADOS_ACTIVOS) },
  todos: { label: 'Todos', aplicar: (q) => q },
}

function inicioDeHoy() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

export default function Caja() {
  const { puedeCobrar, cargando: cargandoRol } = useRol()
  const [params, setParams] = useSearchParams()
  const [filtro, setFiltro] = useState(null)
  const [search, setSearch] = useState('')
  const busqueda = useDebounce(limpiarBusqueda(search), 300)
  const [pedidos, setPedidos] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [hoy, setHoy] = useState(null)
  const [detalle, setDetalle] = useState(null) // { id, tab }

  // Filtro por defecto según el rol: caja ve lo que falta cobrar; el operador
  // y los empleados, lo que falta entregar.
  useEffect(() => {
    if (!cargandoRol && filtro === null) setFiltro(puedeCobrar ? 'cobrar' : 'entregar')
  }, [cargandoRol, puedeCobrar, filtro])

  // ?pedido=ID (desde el aviso de pedido nuevo) abre ese pedido para cobrar.
  useEffect(() => {
    const id = params.get('pedido')
    if (id) {
      setDetalle({ id, tab: 'Abonos / Pagos' })
      params.delete('pedido')
      setParams(params, { replace: true })
    }
  }, [params])

  async function cargar(vigente) {
    if (!filtro) return
    let ids = []
    if (busqueda) ids = (await buscarClientes(busqueda, 200, 'id')).map((c) => c.id)

    let q = supabase
      .from('orders')
      .select('id, order_number, date, work_type, total, advance, balance, status, created_at, enviado_a_caja, clients(name, phone)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
    q = FILTROS[filtro].aplicar(q)
    if (busqueda) {
      const f = [`order_number.ilike.%${busqueda}%`]
      if (ids.length) f.push(`client_id.in.(${ids.join(',')})`)
      q = q.or(f.join(','))
    }

    const consultas = [q]
    if (puedeCobrar) {
      const hoy0 = inicioDeHoy()
      // Con el paso 12 también se trae el medio (efectivo / transferencia).
      const columnas = (await medioActivo()) ? 'amount, payment_date, created_at, medio, medio_detalle' : 'amount, payment_date, created_at'
      consultas.push(supabase.from('payments').select(columnas).or(`payment_date.gte.${hoy0},created_at.gte.${hoy0}`))
    }
    const [{ data, error, count }, pagosHoy] = await Promise.all(consultas)
    if (!vigente.ok) return
    if (!error) {
      setPedidos(data ?? [])
      setTotal(count ?? 0)
    }
    if (pagosHoy?.data) {
      // Cobrado hoy = pagos con fecha de hoy. Los abonos atrasados (pagados
      // otro día y digitados hoy) se muestran aparte y no inflan la caja.
      const hoy0 = inicioDeHoy()
      const deHoy = pagosHoy.data.filter((p) => new Date(p.payment_date) >= new Date(hoy0))
      const atrasados = pagosHoy.data.filter((p) => !deHoy.includes(p))
      const sumar = (l) => l.reduce((s, p) => s + Number(p.amount || 0), 0)
      setHoy({
        suma: sumar(deHoy), cantidad: deHoy.length, atrasados: sumar(atrasados), cantAtrasados: atrasados.length,
        porMedio: 'medio' in (pagosHoy.data[0] ?? {}) ? sumarPorMedio(deHoy) : null,
      })
    }
    setLoading(false)
  }

  useEffect(() => {
    const vigente = { ok: true }
    cargar(vigente)
    return () => { vigente.ok = false }
  }, [filtro, busqueda, page, refreshKey, puedeCobrar])

  // Se actualiza sola para que el operador vea cuando caja ya cobró.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible' && !detalle) setRefreshKey((k) => k + 1)
    }, REFRESCO_MS)
    return () => clearInterval(t)
  }, [detalle])

  async function mandarACaja(p) {
    const { error } = await enviarACaja(p.id)
    if (error) return avisar('No se pudo avisar a caja: ' + error.message, 'error')
    avisar(`Caja ya recibió el pedido #${p.order_number}. El cliente puede pasar a pagar.`)
    setRefreshKey((k) => k + 1)
  }

  async function entregar(p) {
    if (Number(p.balance) > 0) {
      if (!puedeCobrar) {
        return avisar(`Debe ${pesos(p.balance)}. El cliente tiene que pagar en caja antes de entregarlo.`, 'error')
      }
      if (!(await confirmar(`Este pedido todavía debe ${pesos(p.balance)}.\n¿Entregarlo de todas formas?`, { titulo: 'Entregar con saldo pendiente', aceptar: 'Sí, entregar' }))) return
    }
    const { error } = await supabase.from('orders').update({ status: 'Entregado' }).eq('id', p.id)
    if (error) return avisar(error.message, 'error')
    avisar(`Pedido #${p.order_number} entregado`)
    setRefreshKey((k) => k + 1)
  }

  const paginas = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <Layout title={puedeCobrar ? 'Caja' : 'Entregas'} refreshKey={refreshKey} showStats={false}>
      {puedeCobrar && hoy && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-panel-border bg-panel-card px-4 py-3">
          <span className="text-sm text-slate-400">Cobrado hoy</span>
          <span className="text-right">
            <b className="text-lg text-green-400">{pesos(hoy.suma)}</b>
            <span className="ml-2 text-xs text-slate-500">{hoy.cantidad} {hoy.cantidad === 1 ? 'abono' : 'abonos'}</span>
            {hoy.porMedio && (
              <span className="mt-1 flex flex-wrap justify-end gap-x-3 gap-y-0.5 text-xs">
                <span className="text-slate-300">{MEDIOS.efectivo.icono} Efectivo <b>{pesos(hoy.porMedio.efectivo)}</b></span>
                <span className="text-slate-300" title={Object.entries(hoy.porMedio.porCuenta).map(([k, v]) => `${k}: ${pesos(v)}`).join(' · ')}>
                  {MEDIOS.transferencia.icono} Transferencia <b>{pesos(hoy.porMedio.transferencia)}</b>
                </span>
                {hoy.porMedio.sinMedio > 0 && <span className="text-amber-300">Sin marcar {pesos(hoy.porMedio.sinMedio)}</span>}
              </span>
            )}
            {hoy.porMedio && Object.keys(hoy.porMedio.porCuenta).length > 0 && (
              <span className="block text-[11px] text-slate-500">
                {Object.entries(hoy.porMedio.porCuenta).map(([k, v]) => `${k} ${pesos(v)}`).join(' · ')}
              </span>
            )}
            {hoy.cantAtrasados > 0 && (
              <span className="block text-xs text-amber-300">
                + {pesos(hoy.atrasados)} digitados hoy con fecha anterior ({hoy.cantAtrasados}), no cuentan en la caja de hoy
              </span>
            )}
          </span>
        </div>
      )}

      {!puedeCobrar && !cargandoRol && (
        <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          💵 Los pagos se hacen en <b>caja</b>. Solo se entregan los pedidos que dicen <b className="text-green-300">PAGADO</b>.
          La lista se actualiza sola cada pocos segundos.
        </div>
      )}

      <div className="bg-panel-card border border-panel-border rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 mb-4">
          <input
            autoFocus
            placeholder="Buscar # de pedido, cliente o teléfono..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            className="flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          />
          <div className="flex gap-2">
            {Object.entries(FILTROS).map(([clave, f]) => (
              <button
                key={clave}
                onClick={() => { setFiltro(clave); setPage(1) }}
                className={`flex-1 sm:flex-none px-3 py-2 rounded-lg text-sm border ${filtro === clave ? 'border-panel-orange bg-panel-orange/15 text-panel-orange' : 'border-panel-border text-slate-300 hover:bg-white/5'}`}
              >
                {f.label}
              </button>
            ))}
            <button onClick={() => setRefreshKey((k) => k + 1)} title="Actualizar" aria-label="Actualizar" className="px-3 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">↻</button>
          </div>
        </div>

        {loading && pedidos.length === 0 && <div className="py-8 text-center text-slate-500 text-sm">Cargando...</div>}
        {!loading && pedidos.length === 0 && (
          <div className="py-8 text-center text-slate-500 text-sm">
            {filtro === 'cobrar' ? 'No hay pedidos pendientes por cobrar.' : 'No hay pedidos para mostrar.'}
          </div>
        )}

        <ul className="space-y-3">
          {pedidos.map((p) => {
            const debe = Number(p.balance) > 0
            const entregado = p.status === 'Entregado'
            return (
              <li key={p.id} className="rounded-lg border border-panel-border bg-panel-bg p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-400">
                      #{p.order_number} · {p.date}
                      {p.enviado_a_caja && debe && !entregado && (
                        <span className="ml-2 text-amber-300">· enviado a caja {haceCuanto(p.enviado_a_caja)}</span>
                      )}
                    </div>
                    <div className="font-medium truncate">{p.clients?.name ?? '—'}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      {p.work_type && <span className={`px-2 py-0.5 rounded-full border ${categoriaDe(p.work_type).chip}`}>{p.work_type}</span>}
                      <span className={`px-2 py-0.5 rounded-full ${ESTADO_BADGE[p.status] ?? 'bg-slate-500/15 text-slate-300'}`}>{p.status}</span>
                      <span className="text-slate-500">Total {pesos(p.total)}</span>
                    </div>
                  </div>
                  <div className={`shrink-0 rounded-lg px-3 py-2 text-right ${debe ? 'bg-red-500/15 text-red-300' : 'bg-green-500/15 text-green-300'}`}>
                    <div className="text-[11px] font-semibold tracking-wide">{debe ? 'DEBE' : 'PAGADO'}</div>
                    {debe && <div className="text-lg font-bold leading-tight">{pesos(p.balance)}</div>}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 border-t border-panel-border/60 pt-3">
                  {puedeCobrar && debe && p.status !== 'Cancelado' && (
                    <button onClick={() => setDetalle({ id: p.id, tab: 'Abonos / Pagos' })} className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600">
                      💵 Cobrar
                    </button>
                  )}
                  {!puedeCobrar && debe && !entregado && (
                    <button onClick={() => mandarACaja(p)} className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 font-medium hover:bg-red-500/25">
                      ➡️ {p.enviado_a_caja ? 'Avisar de nuevo a caja' : 'Enviar a caja'}
                    </button>
                  )}
                  {!entregado && p.status !== 'Cancelado' && (!debe || puedeCobrar) && (
                    <button onClick={() => entregar(p)} className="flex-1 sm:flex-none px-4 py-2 rounded-lg border border-green-500/40 text-green-300 hover:bg-green-500/10">
                      ✓ Entregar
                    </button>
                  )}
                  <button onClick={() => setDetalle({ id: p.id })} className="px-4 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">
                    👁️ Ver
                  </button>
                </div>
              </li>
            )
          })}
        </ul>

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4 text-sm">
            <button disabled={page === 1} onClick={() => setPage((n) => n - 1)} className="px-3 py-1.5 rounded-lg border border-panel-border disabled:opacity-40">Anterior</button>
            <span className="text-slate-400">Página {page} de {paginas}</span>
            <button disabled={page >= paginas} onClick={() => setPage((n) => n + 1)} className="px-3 py-1.5 rounded-lg border border-panel-border disabled:opacity-40">Siguiente</button>
          </div>
        )}
      </div>

      {detalle && (
        <PedidoDetalleModal
          orderId={detalle.id}
          tabInicial={detalle.tab}
          onClose={() => setDetalle(null)}
          onChanged={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </Layout>
  )
}
