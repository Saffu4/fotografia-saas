import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../lib/useAuth'
import { listarProductos, estaBajo } from '../lib/inventario'
import { esPorArea, aLaminas } from '../lib/laser'

// Materiales por área (acrílico) se muestran en láminas.
const cant = (p, n) => esPorArea(p) ? `${aLaminas(n, p).toLocaleString('es-CO')} lám.` : n

// Aviso emergente para caja y administrador cuando un producto del
// inventario llega a su mínimo (o se agota). Al entrar se muestra un
// resumen una sola vez; después, un aviso por cada producto que baje.
// Llega al instante por Realtime y, por si acaso, se revisa cada 30 s.

const REVISAR_MS = 30000
const estado = { userId: null, bajos: null, resumenMostrado: false }

export default function AvisoInventarioBajo() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [avisos, setAvisos] = useState([]) // { clave, titulo, detalle }

  useEffect(() => {
    if (!user) return
    if (estado.userId !== user.id) Object.assign(estado, { userId: user.id, bajos: null, resumenMostrado: false })
    let vigente = true

    async function revisar() {
      const { productos, error } = await listarProductos({ soloActivos: true })
      if (error || !vigente) return // sin migración o sin red: no se avisa nada
      const ahora = productos.filter(estaBajo)
      const ids = new Set(ahora.map((p) => p.id))
      if (estado.bajos === null) {
        estado.bajos = ids
        if (ahora.length && !estado.resumenMostrado) {
          estado.resumenMostrado = true
          setAvisos([{
            clave: 'resumen',
            titulo: ahora.length === 1 ? '1 producto por acabarse' : `${ahora.length} productos por acabarse`,
            detalle: ahora.slice(0, 4).map((p) => `${p.nombre}: ${cant(p, p.existencia)}`).join(' · ') + (ahora.length > 4 ? ' · …' : ''),
          }])
        }
        return
      }
      const nuevos = ahora.filter((p) => !estado.bajos.has(p.id))
      estado.bajos = ids // los que se repusieron vuelven a avisar si bajan otra vez
      if (!nuevos.length) return
      setAvisos((a) => [
        ...a.filter((x) => !nuevos.some((p) => p.id === x.clave)),
        ...nuevos.map((p) => ({
          clave: p.id,
          titulo: p.existencia === 0 ? `Se agotó: ${p.nombre}` : `Se está acabando: ${p.nombre}`,
          detalle: `Quedan ${cant(p, p.existencia)} (mínimo ${cant(p, p.minimo)}).`,
        })),
      ].slice(-3))
    }

    revisar()
    const intervalo = setInterval(revisar, REVISAR_MS)
    const canal = supabase
      .channel(`inventario-bajo-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'productos' }, () => revisar())
      .subscribe()
    return () => { vigente = false; clearInterval(intervalo); supabase.removeChannel(canal) }
  }, [user?.id])

  if (!avisos.length) return null
  const cerrar = (clave) => setAvisos((a) => a.filter((x) => x.clave !== clave))

  return (
    <div className="fixed bottom-20 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2">
      {avisos.map((a) => (
        <div key={a.clave} role="alert" className="rounded-xl border border-red-500/50 bg-panel-card p-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <span className="text-2xl leading-none">📦</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-red-300">{a.titulo}</div>
              <div className="text-sm text-slate-300 break-words">{a.detalle}</div>
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button onClick={() => cerrar(a.clave)} className="px-3 py-1.5 text-sm rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">Luego</button>
            <button onClick={() => { cerrar(a.clave); navigate('/inventario') }} className="px-3 py-1.5 text-sm rounded-lg bg-panel-orange font-medium hover:bg-orange-600">Ver inventario</button>
          </div>
        </div>
      ))}
    </div>
  )
}
