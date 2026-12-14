import { useEffect, useMemo, useState } from 'react'
import Layout from '../components/Layout'
import Modal from '../components/Modal'
import CampoDinero from '../components/CampoDinero'
import { avisar, confirmar } from '../components/Avisos'
import { supabase } from '../lib/supabaseClient'
import { useRol } from '../lib/rol'
import { pesos, aPesosNumero } from '../lib/utilidades'
import {
  listarProductos, registrarMovimiento, mensajeInventario, estaBajo,
  TIPOS_MOVIMIENTO, cantidadConUnidad,
} from '../lib/inventario'
import { esPorArea, areaLamina, aLaminas, formatoArea, ejemploTarifa } from '../lib/laser'

// Inventario: lo que hay en bodega (mugs, cajas, insumos).
// Caja y el administrador crean productos, registran lo que llega (con su
// costo) y corrigen con un conteo. Los demás lo consultan y lo descuentan
// al crear un pedido.

const campo = 'w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange'
const fechaHora = (iso) => new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

function ProductoModal({ producto, esAdmin, conArea, onClose, onSaved }) {
  const nuevo = !producto
  const area0 = esPorArea(producto)
  const [f, setF] = useState({
    nombre: producto?.nombre ?? '',
    unidad: producto?.unidad ?? 'unidad',
    minimo: area0 ? aLaminas(producto.minimo, producto) : producto?.minimo ?? 0,
    activo: producto?.activo ?? true,
    inicial: '',
    costo: '',
    // Corte láser (paso 14): material en láminas que se descuenta por área.
    porArea: area0,
    ancho: producto?.lamina_ancho != null ? Number(producto.lamina_ancho) : 120,
    alto: producto?.lamina_alto != null ? Number(producto.lamina_alto) : 240,
    precio_cm2: Number(producto?.precio_cm2 || 0) || '',
    corte_pieza: Number(producto?.corte_pieza || 0) || '',
    corte_cm2: Number(producto?.corte_cm2 || 0) || '',
  })
  const [guardando, setGuardando] = useState(false)
  const conMedidas = { por_area: true, lamina_ancho: Number(f.ancho), lamina_alto: Number(f.alto) }
  const ejemplo = f.porArea ? ejemploTarifa({ ...conMedidas, precio_cm2: f.precio_cm2, corte_pieza: aPesosNumero(f.corte_pieza), corte_cm2: f.corte_cm2 }) : null

  async function guardar(e) {
    e.preventDefault()
    const area = f.porArea ? Number(f.ancho) * Number(f.alto) : 0
    if (f.porArea && !(Number(f.ancho) > 0 && Number(f.alto) > 0)) return avisar('Escribe el ancho y el alto de la lámina.', 'error')
    // En materiales por área la cantidad se escribe en láminas y se guarda en cm².
    const inicial = f.porArea ? Math.round((Number(f.inicial) || 0) * area) : Math.trunc(Number(f.inicial) || 0)
    if (nuevo && inicial > 0 && aPesosNumero(f.costo) <= 0) {
      return avisar(f.porArea ? 'Escribe el costo de cada lámina.' : 'Escribe el costo por unidad de lo que ya tienes.', 'error')
    }
    setGuardando(true)
    const datos = {
      nombre: f.nombre.trim(),
      unidad: f.porArea ? 'lámina' : f.unidad.trim() || 'unidad',
      minimo: f.porArea ? Math.max(0, Math.round((Number(f.minimo) || 0) * area)) : Math.max(0, Math.trunc(Number(f.minimo) || 0)),
      activo: f.activo,
    }
    if (conArea) {
      Object.assign(datos, f.porArea
        ? { por_area: true, lamina_ancho: Number(f.ancho), lamina_alto: Number(f.alto), precio_cm2: Number(f.precio_cm2) || 0, corte_pieza: aPesosNumero(f.corte_pieza), corte_cm2: Number(f.corte_cm2) || 0 }
        : (nuevo ? { por_area: false } : {}))
    }
    const { data, error } = nuevo
      ? await supabase.from('productos').insert(datos).select('id').single()
      : await supabase.from('productos').update(datos).eq('id', producto.id).select('id').single()
    if (!error && nuevo && inicial > 0) {
      const costoUnitario = f.porArea ? Math.round((aPesosNumero(f.costo) / area) * 10000) / 10000 : aPesosNumero(f.costo)
      const r = await registrarMovimiento({ producto_id: data.id, tipo: 'entrada', cantidad: inicial, costo_unitario: costoUnitario, nota: 'Existencia inicial' })
      if (r.error) {
        setGuardando(false)
        avisar(`Producto creado, pero la existencia inicial no se guardó (${mensajeInventario(r.error)}). Regístrala con "+ Entrada".`, 'error')
        return onSaved()
      }
    }
    setGuardando(false)
    if (error) return avisar(mensajeInventario(error), 'error')
    avisar(nuevo ? 'Producto creado' : 'Producto actualizado')
    onSaved()
  }

  // Solo el administrador: borra el producto y su historial. Si ya se usó en
  // pedidos, la base no lo borra: lo desactiva (para no perder lo que llevó
  // cada pedido).
  async function borrar() {
    if (!(await confirmar(`¿Borrar "${producto.nombre}"?\nSe borra también su historial de entradas y conteos. Si ya se usó en algún pedido, solo se desactiva.`,
      { peligro: true, aceptar: 'Borrar', titulo: 'Borrar producto' }))) return
    setGuardando(true)
    const { data, error } = await supabase.rpc('borrar_producto', { p_id: producto.id })
    setGuardando(false)
    if (error) {
      return avisar(['PGRST202', '42883'].includes(error.code) ? 'Falta activar el borrado de productos en la base de datos (paso 13).' : error.message, 'error')
    }
    avisar(data === 'desactivado' ? `"${producto.nombre}" ya se usó en pedidos: se desactivó en vez de borrarse.` : `"${producto.nombre}" borrado`)
    onSaved()
  }

  return (
    <Modal title={nuevo ? 'Nuevo producto' : `Editar: ${producto.nombre}`} onClose={onClose}>
      <form onSubmit={guardar} className="space-y-4">
        <div>
          <label className="block text-sm mb-1 text-slate-300">Nombre *</label>
          <input required maxLength={60} autoFocus value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Ej: Mug blanco 11 oz" className={campo} />
        </div>
        {conArea && (
          <label className={`flex items-center gap-2 text-sm ${nuevo ? 'text-slate-300' : 'text-slate-500'}`}>
            <input type="checkbox" disabled={!nuevo} checked={f.porArea} onChange={(e) => setF({ ...f, porArea: e.target.checked })} />
            ✂️ Material en láminas para corte láser (se descuenta por área)
          </label>
        )}
        {f.porArea && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm mb-1 text-slate-300">Lámina: ancho (cm)</label>
              <input type="number" min="1" step="0.1" inputMode="decimal" disabled={!nuevo && producto?.existencia > 0} value={f.ancho} onChange={(e) => setF({ ...f, ancho: e.target.value })} className={campo} />
            </div>
            <div>
              <label className="block text-sm mb-1 text-slate-300">Lámina: alto (cm)</label>
              <input type="number" min="1" step="0.1" inputMode="decimal" disabled={!nuevo && producto?.existencia > 0} value={f.alto} onChange={(e) => setF({ ...f, alto: e.target.value })} className={campo} />
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {!f.porArea ? (
            <div>
              <label className="block text-sm mb-1 text-slate-300">Se cuenta por</label>
              <input maxLength={20} value={f.unidad} onChange={(e) => setF({ ...f, unidad: e.target.value })} placeholder="unidad, caja, rollo…" className={campo} />
            </div>
          ) : <div className="text-sm text-slate-400 self-end pb-2">Se cuenta en láminas (y cm²)</div>}
          <div>
            <label className="block text-sm mb-1 text-slate-300">{f.porArea ? 'Avisar cuando queden (láminas)' : 'Avisar cuando queden'}</label>
            <input type="number" min="0" step={f.porArea ? '0.1' : '1'} inputMode="decimal" value={f.minimo} onChange={(e) => setF({ ...f, minimo: e.target.value })} className={campo} />
          </div>
        </div>
        {f.porArea && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-3">
            <div className="text-sm font-medium text-sky-200">✂️ Tarifa estándar de corte láser</div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs mb-1 text-slate-300">Material ($ por cm²)</label>
                <input type="number" min="0" step="0.01" inputMode="decimal" value={f.precio_cm2} onChange={(e) => setF({ ...f, precio_cm2: e.target.value })} placeholder="0" className={campo} />
              </div>
              <div>
                <label className="block text-xs mb-1 text-slate-300">Corte por pieza ($)</label>
                <CampoDinero value={f.corte_pieza} onChange={(v) => setF((x) => ({ ...x, corte_pieza: v }))} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
              </div>
              <div>
                <label className="block text-xs mb-1 text-slate-300">Corte ($ por cm²)</label>
                <input type="number" min="0" step="0.01" inputMode="decimal" value={f.corte_cm2} onChange={(e) => setF({ ...f, corte_cm2: e.target.value })} placeholder="0" className={campo} />
              </div>
            </div>
            <p className="text-xs text-slate-400">
              {Number(f.precio_cm2) > 0 && Number(f.ancho) > 0 && Number(f.alto) > 0 && <>Material a la venta: {pesos(Number(f.precio_cm2) * Number(f.ancho) * Number(f.alto))} la lámina. </>}
              {ejemplo && !ejemplo.sinTarifa
                ? <>Ejemplo, 1 pieza de 30×20 cm: <b className="text-slate-200">{pesos(ejemplo.total)}</b> (material {pesos(ejemplo.material)} + corte {pesos(ejemplo.corte)}).</>
                : 'Escribe la tarifa para que la calculadora del pedido dé el precio.'}
            </p>
          </div>
        )}
        {nuevo ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm mb-1 text-slate-300">{f.porArea ? '¿Cuántas láminas hay ahora?' : '¿Cuántos hay ahora?'}</label>
              <input type="number" min="0" step={f.porArea ? '0.01' : '1'} inputMode="decimal" value={f.inicial} onChange={(e) => setF({ ...f, inicial: e.target.value })} placeholder="0" className={campo} />
            </div>
            <div>
              <label className="block text-sm mb-1 text-slate-300">{f.porArea ? 'Costo por lámina' : 'Costo por unidad'}</label>
              <CampoDinero value={f.costo} onChange={(v) => setF((x) => ({ ...x, costo: v }))} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
            </div>
          </div>
        ) : (
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} />
            Activo (si lo desactivas, ya no aparece para descontar en los pedidos)
          </label>
        )}
        <p className="text-xs text-slate-500">
          {nuevo ? 'La cantidad después solo cambia con entradas, pedidos o un conteo: así queda registro de todo.' : 'La cantidad no se edita aquí: usa "+ Entrada" o "Contar".'}
        </p>
        <div className="flex justify-end gap-3">
          {!nuevo && esAdmin && (
            <button type="button" disabled={guardando} onClick={borrar} className="mr-auto px-4 py-2 rounded-lg text-red-400 hover:bg-red-500/10 disabled:opacity-50">🗑️ Borrar</button>
          )}
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">Cancelar</button>
          <button disabled={guardando} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">{guardando ? 'Guardando...' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  )
}

// Entrada (llegó mercancía) o conteo (ajuste a lo que de verdad hay).
function MovimientoModal({ producto, tipo, onClose, onSaved }) {
  const esEntrada = tipo === 'entrada'
  // Materiales por área: se escribe en láminas (con decimales) y se guarda en cm².
  const area = esPorArea(producto) ? areaLamina(producto) : 0
  const [cantidad, setCantidad] = useState('')
  const [costo, setCosto] = useState(esEntrada && producto.costo > 0 ? Math.round(Number(producto.costo) * (area || 1)) : '')
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const n = area ? Math.round(Number(cantidad) * area) : Math.trunc(Number(cantidad))
  const diferencia = esEntrada ? n : n - producto.existencia
  const mostrar = (cm2) => area ? formatoArea(cm2, producto) : cm2

  async function guardar(e) {
    e.preventDefault()
    if (esEntrada && !(n > 0)) return avisar('Escribe cuántos llegaron.', 'error')
    if (esEntrada && aPesosNumero(costo) <= 0) return avisar('Escribe el costo por unidad.', 'error')
    if (!esEntrada && (cantidad === '' || !(n >= 0))) return avisar('Escribe cuántos hay de verdad.', 'error')
    if (!esEntrada && diferencia === 0) return avisar('La cantidad contada es igual a la del sistema: no hay nada que corregir.')
    if (!esEntrada && !nota.trim()) return avisar('Escribe el motivo del ajuste (ej: se rompieron 2).', 'error')
    setGuardando(true)
    const { error } = await registrarMovimiento({
      producto_id: producto.id, tipo, cantidad: diferencia,
      costo_unitario: esEntrada ? (area ? Math.round((aPesosNumero(costo) / area) * 10000) / 10000 : aPesosNumero(costo)) : null, nota,
    })
    setGuardando(false)
    if (error) return avisar(mensajeInventario(error), 'error')
    avisar(esEntrada ? `Entrada registrada: +${area ? formatoArea(n, producto) : n}` : 'Conteo registrado')
    onSaved()
  }

  return (
    <Modal title={`${esEntrada ? 'Entrada' : 'Contar'}: ${producto.nombre}`} onClose={onClose}>
      <form onSubmit={guardar} className="space-y-4">
        <p className="text-sm text-slate-400">En el sistema hay <b className="text-slate-200">{area ? formatoArea(producto.existencia, producto) : cantidadConUnidad(producto.existencia, producto.unidad)}</b>.</p>
        <div className={esEntrada ? 'grid grid-cols-2 gap-3' : ''}>
          <div>
            <label className="block text-sm mb-1 text-slate-300">{area ? (esEntrada ? '¿Cuántas láminas llegaron? *' : '¿Cuántas láminas hay de verdad? *') : (esEntrada ? '¿Cuántos llegaron? *' : '¿Cuántos hay de verdad? *')}</label>
            <input type="number" min={esEntrada && !area ? 1 : 0} step={area ? '0.01' : '1'} inputMode="decimal" autoFocus required value={cantidad} onChange={(e) => setCantidad(e.target.value)} className={campo} />
            {area > 0 && !esEntrada && <p className="mt-1 text-xs text-slate-500">Mide los retazos y súmalos: media lámina = 0,5.</p>}
          </div>
          {esEntrada && (
            <div>
              <label className="block text-sm mb-1 text-slate-300">{area ? 'Costo por lámina *' : 'Costo por unidad *'}</label>
              <CampoDinero required value={costo} onChange={setCosto} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
            </div>
          )}
        </div>
        {esEntrada && n > 0 && aPesosNumero(costo) > 0 && (
          <p className="text-sm text-slate-400">Total de la compra: <b className="text-slate-200">{pesos((area ? Number(cantidad) : n) * aPesosNumero(costo))}</b> · quedarán {mostrar(producto.existencia + n)}</p>
        )}
        {!esEntrada && cantidad !== '' && n >= 0 && diferencia !== 0 && (
          <p className={`text-sm ${diferencia < 0 ? 'text-amber-300' : 'text-green-400'}`}>Se {diferencia < 0 ? 'restan' : 'suman'} {mostrar(Math.abs(diferencia))} para quedar en {mostrar(n)}.</p>
        )}
        <div>
          <label className="block text-sm mb-1 text-slate-300">{esEntrada ? 'Nota (proveedor, factura…)' : 'Motivo *'}</label>
          <input maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={esEntrada ? 'Opcional' : 'Ej: se rompieron 2 al estampar'} className={campo} />
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">Cancelar</button>
          <button disabled={guardando} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">{guardando ? 'Guardando...' : 'Registrar'}</button>
        </div>
      </form>
    </Modal>
  )
}

function HistorialModal({ producto, onClose }) {
  const [movs, setMovs] = useState(null)
  useEffect(() => {
    supabase.from('inventario_movimientos')
      .select('id, tipo, cantidad, costo_unitario, existencia_despues, nota, created_at, orders(order_number)')
      .eq('producto_id', producto.id)
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => setMovs(error ? [] : data ?? []))
  }, [producto.id])

  return (
    <Modal title={`Historial: ${producto.nombre}`} onClose={onClose} wide>
      {movs === null ? <p className="text-slate-400">Cargando...</p> : movs.length === 0 ? <p className="text-slate-500">Sin movimientos todavía.</p> : (
        <ul className="divide-y divide-panel-border text-sm">
          {movs.map((m) => (
            <li key={m.id} className="py-2.5 flex items-start gap-3">
              <div className={`${esPorArea(producto) ? 'w-24' : 'w-14'} shrink-0 text-right font-semibold ${m.cantidad > 0 ? 'text-green-400' : 'text-amber-300'}`}>{m.cantidad > 0 ? '+' : ''}{esPorArea(producto) ? formatoArea(m.cantidad, producto, { corto: true }) : m.cantidad}</div>
              <div className="min-w-0 flex-1">
                <div className="text-slate-200">
                  <span className={TIPOS_MOVIMIENTO[m.tipo]?.color}>{TIPOS_MOVIMIENTO[m.tipo]?.nombre ?? m.tipo}</span>
                  {m.orders?.order_number && <span className="text-slate-400"> · pedido #{m.orders.order_number}</span>}
                  {m.costo_unitario != null && <span className="text-slate-400"> · {esPorArea(producto) ? `${pesos(m.costo_unitario * areaLamina(producto))} la lámina` : `${pesos(m.costo_unitario)} c/u`}</span>}
                </div>
                {m.nota && <div className="text-slate-400 break-words">{m.nota}</div>}
                <div className="text-xs text-slate-500">{fechaHora(m.created_at)}</div>
              </div>
              <div className="shrink-0 text-right text-xs text-slate-500">quedaron<br /><b className="text-slate-300 text-sm">{m.existencia_despues == null ? '—' : esPorArea(producto) ? formatoArea(m.existencia_despues, producto, { corto: true }) : m.existencia_despues}</b></div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

export default function Inventario() {
  const { puedeCobrar, esAdmin, cargando: cargandoRol } = useRol()
  const [productos, setProductos] = useState([])
  const [estado, setEstado] = useState('cargando') // cargando | listo | sin-migracion | error
  const [buscar, setBuscar] = useState('')
  const [soloBajos, setSoloBajos] = useState(false)
  const [verInactivos, setVerInactivos] = useState(false)
  const [modal, setModal] = useState(null) // { tipo, producto }
  const [conArea, setConArea] = useState(false) // paso 14 (corte láser) activo

  async function cargar() {
    const r = await listarProductos()
    if (r.sinInventario) return setEstado('sin-migracion')
    if (r.error) { setEstado('error'); return avisar('No se pudo cargar el inventario: ' + r.error.message, 'error') }
    setProductos(r.productos)
    setConArea(r.conArea)
    setEstado('listo')
  }
  useEffect(() => { cargar() }, [])

  const activos = productos.filter((p) => p.activo)
  const bajos = activos.filter(estaBajo)
  const valorBodega = activos.reduce((s, p) => s + p.existencia * Number(p.costo || 0), 0)
  const visibles = useMemo(() => {
    const t = buscar.trim().toLowerCase()
    return productos
      .filter((p) => verInactivos || p.activo)
      .filter((p) => !soloBajos || (p.activo && estaBajo(p)))
      .filter((p) => !t || p.nombre.toLowerCase().includes(t))
  }, [productos, buscar, soloBajos, verInactivos])

  const cerrar = () => setModal(null)
  const guardado = () => { setModal(null); cargar() }

  return (
    <Layout title="Inventario" showStats={false}>
      {estado === 'sin-migracion' && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          El inventario todavía no está activado en la base de datos (falta el paso 10). Pídele al administrador que lo active.
        </div>
      )}
      {estado !== 'sin-migracion' && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-5">
            <div className="rounded-xl bg-panel-card border border-panel-border p-4">
              <div className="text-xs text-slate-400">Productos</div>
              <div className="text-2xl font-bold">{activos.length}</div>
            </div>
            <button onClick={() => setSoloBajos((v) => !v)} className={`text-left rounded-xl border p-4 ${bajos.length ? 'bg-red-500/10 border-red-500/40' : 'bg-panel-card border-panel-border'} ${soloBajos ? 'ring-2 ring-red-400' : ''}`}>
              <div className="text-xs text-slate-400">Por acabarse {soloBajos && '· filtrando'}</div>
              <div className={`text-2xl font-bold ${bajos.length ? 'text-red-400' : ''}`}>{bajos.length}</div>
            </button>
            {puedeCobrar && (
              <div className="col-span-2 sm:col-span-1 rounded-xl bg-panel-card border border-panel-border p-4">
                <div className="text-xs text-slate-400">Valor en bodega (al costo)</div>
                <div className="text-2xl font-bold text-panel-green">{pesos(valorBodega)}</div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 mb-4">
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar producto..." className={`${campo} flex-1 min-w-[180px]`} />
            {puedeCobrar && (
              <>
                <label className="flex items-center gap-2 text-sm text-slate-400">
                  <input type="checkbox" checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> Ver desactivados
                </label>
                <button onClick={() => setModal({ tipo: 'producto' })} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600">+ Nuevo producto</button>
              </>
            )}
          </div>

          {estado === 'cargando' || cargandoRol ? <p className="text-slate-400">Cargando...</p> : visibles.length === 0 ? (
            <p className="text-slate-500 py-8 text-center">
              {productos.length === 0 ? (puedeCobrar ? 'Todavía no hay productos. Crea el primero con "+ Nuevo producto".' : 'Todavía no hay productos. Caja los agrega.') : 'Ningún producto coincide.'}
            </p>
          ) : (
            <div className="rounded-xl border border-panel-border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-panel-card text-slate-400 text-xs uppercase">
                  <tr>
                    <th className="text-left px-4 py-3">Producto</th>
                    <th className="text-right px-3 py-3">Hay</th>
                    <th className="text-right px-3 py-3 hidden sm:table-cell">Mínimo</th>
                    {puedeCobrar && <th className="text-right px-3 py-3 hidden md:table-cell">Costo prom.</th>}
                    {puedeCobrar && <th className="text-right px-3 py-3 hidden md:table-cell">Valor</th>}
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-panel-border">
                  {visibles.map((p) => {
                    const bajo = p.activo && estaBajo(p)
                    return (
                      <tr key={p.id} className={`${bajo ? 'bg-red-500/10' : ''} ${p.activo ? '' : 'opacity-50'}`}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{p.nombre}</div>
                          <div className="text-xs text-slate-500">
                            {esPorArea(p) ? `✂️ lámina ${Number(p.lamina_ancho)}×${Number(p.lamina_alto)} cm` : `por ${p.unidad}`}
                            {!p.activo && ' · desactivado'}
                            {bajo && <span className="text-red-400 font-semibold"> · {p.existencia === 0 ? 'AGOTADO' : 'por acabarse'}</span>}
                          </div>
                        </td>
                        <td className={`text-right px-3 py-3 ${bajo ? 'text-red-400' : ''}`}>
                          {esPorArea(p) ? (
                            <>
                              <div className="text-lg font-bold">{aLaminas(p.existencia, p).toLocaleString('es-CO')} <span className="text-xs font-normal">lám.</span></div>
                              <div className="text-[11px] text-slate-500">{Number(p.existencia).toLocaleString('es-CO')} cm²</div>
                            </>
                          ) : <span className="text-lg font-bold">{p.existencia}</span>}
                        </td>
                        <td className="text-right px-3 py-3 text-slate-400 hidden sm:table-cell">{esPorArea(p) ? `${aLaminas(p.minimo, p).toLocaleString('es-CO')} lám.` : p.minimo}</td>
                        {puedeCobrar && <td className="text-right px-3 py-3 text-slate-300 hidden md:table-cell">{esPorArea(p) ? <>{pesos(p.costo * areaLamina(p))}<span className="text-xs text-slate-500">/lám.</span></> : pesos(p.costo)}</td>}
                        {puedeCobrar && <td className="text-right px-3 py-3 text-slate-300 hidden md:table-cell">{pesos(p.existencia * p.costo)}</td>}
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {puedeCobrar && p.activo && <button onClick={() => setModal({ tipo: 'entrada', producto: p })} className="px-2.5 py-1 rounded-md bg-green-600/20 text-green-300 hover:bg-green-600/30">+ Entrada</button>}
                            {puedeCobrar && <button onClick={() => setModal({ tipo: 'ajuste', producto: p })} className="px-2.5 py-1 rounded-md border border-panel-border text-slate-300 hover:bg-white/5">Contar</button>}
                            {puedeCobrar && <button onClick={() => setModal({ tipo: 'producto', producto: p })} aria-label={`Editar ${p.nombre}`} className="px-2.5 py-1 rounded-md border border-panel-border text-slate-300 hover:bg-white/5">✏️</button>}
                            <button onClick={() => setModal({ tipo: 'historial', producto: p })} className="px-2.5 py-1 rounded-md border border-panel-border text-slate-300 hover:bg-white/5">Historial</button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!puedeCobrar && estado === 'listo' && (
            <p className="mt-4 text-xs text-slate-500">Lo que usas se descuenta solo al crear el pedido (sección "Productos del inventario"). Si algo se acabó, avísale a caja.</p>
          )}
        </>
      )}

      {modal?.tipo === 'producto' && <ProductoModal producto={modal.producto} esAdmin={esAdmin} conArea={conArea} onClose={cerrar} onSaved={guardado} />}
      {(modal?.tipo === 'entrada' || modal?.tipo === 'ajuste') && <MovimientoModal producto={modal.producto} tipo={modal.tipo} onClose={cerrar} onSaved={guardado} />}
      {modal?.tipo === 'historial' && <HistorialModal producto={modal.producto} onClose={cerrar} />}
    </Layout>
  )
}
