import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../lib/useAuth'
import Layout from '../components/Layout'
import { COLORES } from '../lib/constantes'
import { cargarOpciones } from '../lib/opciones'
import { avisar, confirmar } from '../components/Avisos'
import TiposClienteConfig from '../components/TiposClienteConfig'
import BaseCajaConfig from '../components/BaseCajaConfig'

// Configuración (solo admin): tipos de trabajo/categorías y trabajadores.
// Se guardan en la tabla opciones (supabase/migracion_2026-12_paso5_opciones.sql).
// Ocultar no borra: la opción deja de aparecer en las listas, pero los
// pedidos viejos conservan su nombre y color.

const SECCIONES = [
  { tipo: 'categoria', titulo: 'Tipos de trabajo / categorías', ayuda: 'Aparecen en Pedidos (tipo de trabajo) y en Agenda (categoría de la cita), cada uno con su color.' },
  { tipo: 'responsable', titulo: 'Trabajadores (responsables)', ayuda: 'Aparecen en el campo "Responsable" de cada pedido.' },
]

const DONDE = [
  ['', 'Pedidos y agenda'],
  ['pedidos', 'Solo pedidos'],
  ['agenda', 'Solo agenda'],
]

function SelectorColor({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {Object.entries(COLORES).map(([clave, c]) => (
        <button
          key={clave} type="button" title={c.nombre} aria-label={c.nombre}
          onClick={() => onChange(clave)}
          className={`h-6 w-6 rounded-full ${c.dot} ${value === clave ? 'ring-2 ring-white ring-offset-2 ring-offset-panel-card' : 'opacity-70 hover:opacity-100'}`}
        />
      ))}
    </div>
  )
}

function Seccion({ seccion, filas, alCambiar }) {
  const { tipo, titulo, ayuda } = seccion
  const esCategoria = tipo === 'categoria'
  const [nuevo, setNuevo] = useState({ nombre: '', color: 'orange', solo: '' })
  const [editando, setEditando] = useState(null) // { id, nombre }
  const [ocupado, setOcupado] = useState(false)

  async function ejecutar(promesa, ok) {
    setOcupado(true)
    const { error } = await promesa
    setOcupado(false)
    if (error) {
      const msg = error.code === '23505' ? 'Ya existe una opción con ese nombre.' : error.message
      avisar(msg, 'error')
      return false
    }
    if (ok) avisar(ok)
    await alCambiar()
    return true
  }

  async function agregar(e) {
    e.preventDefault()
    const nombre = nuevo.nombre.trim()
    if (!nombre) return
    if (filas.some((f) => f.nombre.trim().toLowerCase() === nombre.toLowerCase())) {
      return avisar(`"${nombre}" ya está en la lista. Si está oculta, usa "Mostrar".`, 'error')
    }
    const orden = Math.max(0, ...filas.map((f) => f.orden)) + 1
    const fila = { tipo, nombre, orden, ...(esCategoria ? { color: nuevo.color, solo: nuevo.solo || null } : {}) }
    if (await ejecutar(supabase.from('opciones').insert(fila), `"${nombre}" agregado`)) {
      setNuevo((n) => ({ ...n, nombre: '' }))
    }
  }

  async function renombrar(e) {
    e.preventDefault()
    const fila = filas.find((f) => f.id === editando.id)
    const nombre = editando.nombre.trim()
    if (!nombre || nombre === fila.nombre) return setEditando(null)
    const que = esCategoria ? 'pedidos y citas' : 'pedidos'
    if (!(await confirmar(`"${fila.nombre}" pasará a llamarse "${nombre}".\nTambién se actualizarán los ${que} que lo usan.`, { titulo: 'Renombrar', aceptar: 'Renombrar' }))) return
    if (await ejecutar(supabase.rpc('renombrar_opcion', { p_id: fila.id, p_nombre: nombre }), 'Nombre actualizado')) setEditando(null)
  }

  function actualizar(fila, cambios, ok) {
    return ejecutar(supabase.from('opciones').update(cambios).eq('id', fila.id), ok)
  }

  // Intercambia el orden con la vecina (si hay órdenes repetidos, los rehace).
  async function mover(i, paso) {
    const j = i + paso
    if (j < 0 || j >= filas.length) return
    const reordenadas = [...filas]
    ;[reordenadas[i], reordenadas[j]] = [reordenadas[j], reordenadas[i]]
    setOcupado(true)
    const cambios = reordenadas
      .map((f, k) => ({ id: f.id, orden: k + 1, antes: f.orden }))
      .filter((f) => f.orden !== f.antes)
    const res = await Promise.all(cambios.map((c) => supabase.from('opciones').update({ orden: c.orden }).eq('id', c.id)))
    setOcupado(false)
    const error = res.find((r) => r.error)?.error
    if (error) avisar(error.message, 'error')
    await alCambiar()
  }

  return (
    <section className="bg-panel-card border border-panel-border rounded-xl p-4 sm:p-6">
      <h2 className="font-semibold text-lg">{titulo}</h2>
      <p className="text-sm text-slate-400 mb-4">{ayuda}</p>

      <ul className="divide-y divide-panel-border/60">
        {filas.length === 0 && <li className="py-3 text-sm text-slate-500">Todavía no hay opciones.</li>}
        {filas.map((f, i) => (
          <li key={f.id} className={`py-3 ${f.activo ? '' : 'opacity-50'}`}>
            <div className="flex flex-wrap items-center gap-2">
              {esCategoria && <span className={`h-3 w-3 shrink-0 rounded-full ${(COLORES[f.color] ?? COLORES.slate).dot}`} />}

              {editando?.id === f.id ? (
                <form onSubmit={renombrar} className="flex flex-1 min-w-0 gap-2">
                  <input
                    autoFocus maxLength={40}
                    value={editando.nombre}
                    onChange={(e) => setEditando({ ...editando, nombre: e.target.value })}
                    className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-panel-bg border border-panel-border"
                  />
                  <button disabled={ocupado} className="px-3 py-1 rounded-lg bg-panel-orange text-sm">Guardar</button>
                  <button type="button" onClick={() => setEditando(null)} className="px-3 py-1 rounded-lg border border-panel-border text-sm">Cancelar</button>
                </form>
              ) : (
                <>
                  <span className="flex-1 min-w-0 font-medium truncate">
                    {f.nombre}
                    {!f.activo && <span className="ml-2 text-xs text-slate-500">(oculta)</span>}
                    {esCategoria && f.solo && <span className="ml-2 text-xs text-slate-500">· solo {f.solo}</span>}
                  </span>
                  <div className="flex items-center gap-1">
                    <button disabled={ocupado || i === 0} onClick={() => mover(i, -1)} title="Subir" aria-label="Subir" className="h-8 w-8 rounded-lg hover:bg-white/5 disabled:opacity-30">↑</button>
                    <button disabled={ocupado || i === filas.length - 1} onClick={() => mover(i, 1)} title="Bajar" aria-label="Bajar" className="h-8 w-8 rounded-lg hover:bg-white/5 disabled:opacity-30">↓</button>
                    <button disabled={ocupado} onClick={() => setEditando({ id: f.id, nombre: f.nombre })} title="Renombrar" aria-label="Renombrar" className="h-8 w-8 rounded-lg hover:bg-white/5">✏️</button>
                    <button
                      disabled={ocupado}
                      onClick={() => actualizar(f, { activo: !f.activo }, f.activo ? `"${f.nombre}" oculta` : `"${f.nombre}" visible`)}
                      className="px-2 h-8 rounded-lg border border-panel-border text-xs hover:bg-white/5"
                    >
                      {f.activo ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                </>
              )}
            </div>

            {esCategoria && editando?.id !== f.id && (
              <details className="mt-2 ml-5 text-sm">
                <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Color y dónde aparece</summary>
                <div className="mt-2 space-y-2">
                  <SelectorColor value={f.color} onChange={(color) => actualizar(f, { color })} />
                  <select
                    value={f.solo ?? ''} disabled={ocupado}
                    onChange={(e) => actualizar(f, { solo: e.target.value || null })}
                    className="px-2 py-1.5 rounded-lg bg-panel-bg border border-panel-border text-sm"
                  >
                    {DONDE.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </select>
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>

      <form onSubmit={agregar} className="mt-4 pt-4 border-t border-panel-border space-y-3">
        <div className="flex gap-2">
          <input
            placeholder={esCategoria ? 'Nuevo tipo de trabajo (ej. Impresión y corte)' : 'Nombre del trabajador'}
            maxLength={40}
            value={nuevo.nombre}
            onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
            className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          />
          <button disabled={ocupado || !nuevo.nombre.trim()} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">
            + Agregar
          </button>
        </div>
        {esCategoria && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <SelectorColor value={nuevo.color} onChange={(color) => setNuevo({ ...nuevo, color })} />
            <select
              value={nuevo.solo}
              onChange={(e) => setNuevo({ ...nuevo, solo: e.target.value })}
              className="px-2 py-1.5 rounded-lg bg-panel-bg border border-panel-border text-sm"
            >
              {DONDE.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>
        )}
      </form>
    </section>
  )
}

export default function Configuracion() {
  const { user } = useAuth()
  const [filas, setFilas] = useState([])
  const [estado, setEstado] = useState('cargando') // cargando | listo | sin_tabla | error
  const [errorMsg, setErrorMsg] = useState('')

  async function cargar() {
    const { data, error } = await supabase.from('opciones').select('*').order('orden').order('nombre')
    if (error) {
      // 42P01 / PGRST205: la tabla no existe (paso 5 sin correr).
      if (['42P01', 'PGRST205'].includes(error.code)) return setEstado('sin_tabla')
      setErrorMsg(error.message)
      return setEstado('error')
    }
    setFilas(data ?? [])
    setEstado('listo')
    await cargarOpciones(user?.id, true) // el resto de la app ve los cambios
  }

  useEffect(() => { cargar() }, [])

  return (
    <Layout title="Configuración" showStats={false}>
      {estado === 'cargando' && <div className="py-10 text-center text-slate-500">Cargando...</div>}
      {estado === 'sin_tabla' && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          Para editar las listas desde aquí hay que correr <code>supabase/migracion_2026-12_paso5_opciones.sql</code> en Supabase.
        </div>
      )}
      {estado === 'error' && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
          No se pudieron cargar las listas: {errorMsg}. <button onClick={cargar} className="underline">Intentar de nuevo</button>
        </div>
      )}
      {estado === 'listo' && (
        <div className="grid gap-6 xl:grid-cols-2">
          {SECCIONES.map((s) => (
            <Seccion key={s.tipo} seccion={s} filas={filas.filter((f) => f.tipo === s.tipo)} alCambiar={cargar} />
          ))}
          <TiposClienteConfig />
          <BaseCajaConfig />
        </div>
      )}
    </Layout>
  )
}
