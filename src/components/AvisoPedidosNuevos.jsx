import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../lib/useAuth'
import { pesos } from '../lib/utilidades'

// Aviso emergente para la cuenta de caja: cada pedido que crea otra persona
// aparece arriba a la derecha con "Cobrar" (abre el pedido en Caja) o "Luego".
// Llega al instante por Supabase Realtime; si Realtime no está activo, se
// revisa cada 15 segundos de todas formas.

const REVISAR_MS = 15000
const MAX_VISIBLES = 3
// Se revisa un poco hacia atrás porque created_at es la hora en que empezó a
// guardarse el pedido y puede llegar unos segundos tarde. Los repetidos se
// descartan con `vistos`.
const MARGEN_MS = 2 * 60000

// Se guarda fuera del componente para no perder la cola al cambiar de página.
// Si entra otra cuenta en el mismo navegador, se reinicia.
const estado = { userId: null, desde: null, desdeEnvio: null, cola: [], vistos: new Set(), oyentes: new Set() }
const avisarCambio = () => estado.oyentes.forEach((f) => f([...estado.cola]))

function sonar() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = 880
    g.gain.setValueAtTime(0.15, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
    o.connect(g).connect(ctx.destination)
    o.start()
    o.stop(ctx.currentTime + 0.4)
    o.onended = () => ctx.close()
  } catch { /* sin sonido: no pasa nada */ }
}

const restar = (iso, ms) => new Date(new Date(iso).getTime() - ms).toISOString()

async function revisar(miId) {
  if (estado.userId !== miId) {
    estado.userId = miId
    estado.desde = null
    estado.desdeEnvio = null
    estado.cola = []
    estado.vistos = new Set()
    avisarCambio()
  }
  if (!estado.desde) {
    // Punto de partida: el pedido más reciente que ya existe (hora del
    // servidor, no del reloj de este equipo). Lo que ya existía no se avisa.
    const { data } = await supabase.from('orders').select('created_at').order('created_at', { ascending: false }).limit(1)
    const desde = data?.[0]?.created_at ?? new Date().toISOString()
    const { data: recientes } = await supabase.from('orders').select('id').gte('created_at', restar(desde, MARGEN_MS))
    ;(recientes ?? []).forEach((p) => estado.vistos.add(p.id))
    estado.desde = desde
    // Pedidos que un empleado manda a caja: se avisan desde ahora en adelante.
    const { data: env } = await supabase.from('orders').select('enviado_a_caja').not('enviado_a_caja', 'is', null).order('enviado_a_caja', { ascending: false }).limit(1)
    estado.desdeEnvio = env?.[0]?.enviado_a_caja ?? desde
    return
  }
  await revisarEnvios()
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, work_type, total, balance, created_at, user_id, clients(name)')
    .gte('created_at', restar(estado.desde, MARGEN_MS))
    .order('created_at', { ascending: true })
    .limit(50)
  if (error || !data?.length) return
  const ultimo = data[data.length - 1].created_at
  if (ultimo > estado.desde) estado.desde = ultimo
  const nuevos = data.filter((p) => !estado.vistos.has(p.id))
  nuevos.forEach((p) => estado.vistos.add(p.id))
  const deOtros = nuevos.filter((p) => p.user_id !== miId)
  if (!deOtros.length) return
  estado.cola.push(...deOtros)
  avisarCambio()
  sonar()
}

// "Enviar a caja" desde Entregas o desde el detalle del pedido.
async function revisarEnvios() {
  if (!estado.desdeEnvio) return
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, work_type, total, balance, enviado_a_caja, clients(name)')
    .gt('enviado_a_caja', estado.desdeEnvio)
    .order('enviado_a_caja', { ascending: true })
    .limit(20)
  if (error || !data?.length) return // sin la columna (paso 8 sin correr) no hace nada
  estado.desdeEnvio = data[data.length - 1].enviado_a_caja
  const nuevos = data.filter((p) => !estado.vistos.has(`envio:${p.id}:${p.enviado_a_caja}`))
  if (!nuevos.length) return
  nuevos.forEach((p) => estado.vistos.add(`envio:${p.id}:${p.enviado_a_caja}`))
  // Si el pedido ya estaba en la cola, se reemplaza por el aviso de envío.
  const ids = new Set(nuevos.map((p) => p.id))
  estado.cola = estado.cola.filter((p) => !ids.has(p.id))
  estado.cola.unshift(...nuevos.map((p) => ({ ...p, enviado: true })))
  avisarCambio()
  sonar()
}

function quitar(id) {
  estado.cola = estado.cola.filter((p) => p.id !== id)
  avisarCambio()
}

export default function AvisoPedidosNuevos() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [cola, setCola] = useState(estado.cola)

  useEffect(() => {
    estado.oyentes.add(setCola)
    return () => { estado.oyentes.delete(setCola) }
  }, [])

  useEffect(() => {
    if (!user) return
    const id = user.id
    revisar(id)
    const t = setInterval(() => revisar(id), REVISAR_MS)
    // Nombre único por montaje: un canal que se está cerrando no se reutiliza.
    const canal = supabase
      .channel(`pedidos-nuevos-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, () => revisar(id))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, () => revisar(id))
      .subscribe()
    return () => {
      clearInterval(t)
      supabase.removeChannel(canal)
    }
  }, [user?.id])

  if (!cola.length) return null
  const visibles = cola.slice(0, MAX_VISIBLES)

  return (
    <div className="fixed top-3 right-3 left-3 sm:left-auto sm:w-96 z-[70] flex flex-col gap-2">
      {visibles.map((p) => (
        <div key={p.id} role="alert" className="rounded-xl border border-panel-orange/60 bg-panel-card shadow-2xl shadow-black/50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-panel-orange">
                {p.enviado ? `➡️ CLIENTE PASA A CAJA · #${p.order_number}` : `🆕 NUEVO PEDIDO #${p.order_number}`}
              </div>
              <div className="font-medium truncate">{p.clients?.name ?? 'Cliente'}</div>
              <div className="text-xs text-slate-400">{p.work_type || 'Sin tipo'}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[11px] text-slate-400">Por cobrar</div>
              <div className="text-lg font-bold">{pesos(p.balance ?? p.total)}</div>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => { quitar(p.id); navigate(`/caja?pedido=${p.id}`) }}
              className="flex-1 px-3 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600"
            >
              💵 Cobrar
            </button>
            <button onClick={() => quitar(p.id)} className="px-3 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">
              Luego
            </button>
          </div>
        </div>
      ))}
      {cola.length > MAX_VISIBLES && (
        <div className="text-center text-xs text-slate-300 bg-panel-card/90 rounded-lg py-1.5 border border-panel-border">
          y {cola.length - MAX_VISIBLES} pedido(s) más
        </div>
      )}
    </div>
  )
}
