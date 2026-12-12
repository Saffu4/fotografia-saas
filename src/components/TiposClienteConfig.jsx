import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { cargarTiposCliente, formatoPct } from '../lib/descuentos'
import { avisar } from './Avisos'

// Configuración (admin): tipos de cliente y su % de descuento sugerido.
// Caja asigna el tipo a cada cliente; al cobrar, el pedido ofrece aplicar
// ese % (caja puede cambiarlo y debe dejar el motivo).
export default function TiposClienteConfig() {
  const [tipos, setTipos] = useState(null) // null = cargando; false = sin migración
  const [nuevo, setNuevo] = useState({ nombre: '', pct: '' })
  const [edit, setEdit] = useState({}) // id -> pct en edición
  const [ocupado, setOcupado] = useState(false)

  async function cargar() {
    const r = await cargarTiposCliente({ refrescar: true })
    setTipos(r.activo ? r.tipos : false)
  }
  useEffect(() => { cargar() }, [])

  async function ejecutar(promesa, ok) {
    setOcupado(true)
    const { error } = await promesa
    setOcupado(false)
    if (error) {
      avisar(error.code === '23505' ? 'Ya existe un tipo con ese nombre.' : error.code === '23514' ? 'El % debe estar entre 0 y 100.' : error.message, 'error')
      return false
    }
    if (ok) avisar(ok)
    await cargar()
    return true
  }

  const pctValido = (v) => v === '' || (Number(v) >= 0 && Number(v) <= 100)

  async function agregar(e) {
    e.preventDefault()
    const nombre = nuevo.nombre.trim()
    if (!nombre) return
    if (!pctValido(nuevo.pct)) return avisar('El % debe estar entre 0 y 100.', 'error')
    const orden = Math.max(0, ...tipos.map((t) => t.orden)) + 1
    if (await ejecutar(supabase.from('tipos_cliente').insert({ nombre, descuento_pct: Number(nuevo.pct) || 0, orden }), `"${nombre}" agregado`)) {
      setNuevo({ nombre: '', pct: '' })
    }
  }

  async function guardarPct(t) {
    const v = edit[t.id]
    if (v === undefined || Number(v) === Number(t.descuento_pct)) return
    if (!pctValido(v)) return avisar('El % debe estar entre 0 y 100.', 'error')
    if (await ejecutar(supabase.from('tipos_cliente').update({ descuento_pct: Number(v) || 0 }).eq('id', t.id), `${t.nombre}: ${formatoPct(Number(v) || 0)}`)) {
      setEdit(({ [t.id]: _, ...resto }) => resto)
    }
  }

  if (tipos === false) {
    return (
      <section className="bg-panel-card border border-panel-border rounded-xl p-4 sm:p-6 text-sm text-amber-200">
        <h2 className="font-semibold text-lg text-white">Tipos de cliente y descuentos</h2>
        Para activarlo hay que correr <code>supabase/migracion_2026-12_paso11_descuentos.sql</code> en Supabase.
      </section>
    )
  }

  return (
    <section className="bg-panel-card border border-panel-border rounded-xl p-4 sm:p-6">
      <h2 className="font-semibold text-lg">Tipos de cliente y descuentos</h2>
      <p className="text-sm text-slate-400 mb-4">Caja asigna el tipo a cada cliente. Al cobrar, el pedido ofrece aplicar este % (caja puede ajustarlo y deja el motivo).</p>
      {tipos === null ? <p className="text-slate-500 text-sm">Cargando...</p> : (
        <ul className="divide-y divide-panel-border/60">
          {tipos.length === 0 && <li className="py-3 text-sm text-slate-500">Todavía no hay tipos.</li>}
          {tipos.map((t) => (
            <li key={t.id} className={`py-3 flex flex-wrap items-center gap-2 ${t.activo ? '' : 'opacity-50'}`}>
              <span className="flex-1 min-w-0 font-medium truncate">{t.nombre}{!t.activo && <span className="ml-2 text-xs text-slate-500">(oculto)</span>}</span>
              <div className="flex items-center gap-1">
                <input
                  type="number" min="0" max="100" step="0.5" inputMode="decimal" aria-label={`% de descuento de ${t.nombre}`}
                  value={edit[t.id] ?? Number(t.descuento_pct)}
                  onChange={(e) => setEdit({ ...edit, [t.id]: e.target.value })}
                  onBlur={() => guardarPct(t)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); guardarPct(t) } }}
                  className="w-20 px-2 py-1 rounded-lg bg-panel-bg border border-panel-border text-right"
                />
                <span className="text-slate-400 text-sm">%</span>
              </div>
              <button
                disabled={ocupado}
                onClick={() => ejecutar(supabase.from('tipos_cliente').update({ activo: !t.activo }).eq('id', t.id), t.activo ? `"${t.nombre}" oculto` : `"${t.nombre}" visible`)}
                className="px-2 h-8 rounded-lg border border-panel-border text-xs hover:bg-white/5"
              >
                {t.activo ? 'Ocultar' : 'Mostrar'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={agregar} className="mt-4 pt-4 border-t border-panel-border flex gap-2">
        <input
          placeholder="Nuevo tipo (ej. Fotógrafo aliado)" maxLength={40}
          value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
          className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
        />
        <input
          type="number" min="0" max="100" step="0.5" inputMode="decimal" placeholder="%" aria-label="% de descuento"
          value={nuevo.pct} onChange={(e) => setNuevo({ ...nuevo, pct: e.target.value })}
          className="w-20 px-2 py-2 rounded-lg bg-panel-bg border border-panel-border text-right"
        />
        <button disabled={ocupado || !nuevo.nombre.trim()} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">+ Agregar</button>
      </form>
    </section>
  )
}
