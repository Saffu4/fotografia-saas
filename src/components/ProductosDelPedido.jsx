import { useEffect, useState } from 'react'
import { listarProductos, movimientosDePedido, usoPorProducto, cantidadConUnidad, formatoUso } from '../lib/inventario'
import { esPorArea } from '../lib/laser'

// Sección del formulario de pedido: qué productos del inventario se usan
// (mugs, cajas…). Se descuentan al guardar el pedido. Si el inventario no
// está activado o no hay productos, la sección no aparece.
export default function ProductosDelPedido({ orderId, valor, onChange }) {
  const [listo, setListo] = useState(false)
  const [usados, setUsados] = useState([])
  const [eleccion, setEleccion] = useState({ producto_id: '', cantidad: 1 })
  const { productos, elegidos } = valor

  useEffect(() => {
    let vigente = true
    listarProductos({ soloActivos: true }).then((r) => {
      if (!vigente || r.error) return
      onChange((v) => ({ ...v, productos: r.productos }))
      setListo(true)
    })
    if (orderId) movimientosDePedido(orderId).then((r) => vigente && setUsados(usoPorProducto(r.movimientos)))
    return () => { vigente = false }
  }, [orderId])

  // Los materiales por área (acrílico…) van por la calculadora de corte láser.
  const porUnidad = productos.filter((p) => !esPorArea(p))
  if (!listo || (porUnidad.length === 0 && usados.length === 0)) return null

  const elegidoDe = (id) => elegidos.filter((e) => e.producto_id === id).reduce((s, e) => s + e.cantidad, 0)
  const actual = productos.find((p) => p.id === eleccion.producto_id)
  const cantidad = Math.trunc(Number(eleccion.cantidad))
  const disponible = actual ? actual.existencia - elegidoDe(actual.id) : 0
  const noAlcanza = !!actual && cantidad > disponible

  function agregar() {
    if (!actual || !(cantidad > 0) || noAlcanza) return
    onChange((v) => ({ ...v, elegidos: [...v.elegidos, { producto_id: actual.id, cantidad }] }))
    setEleccion({ producto_id: '', cantidad: 1 })
  }
  const quitar = (i) => onChange((v) => ({ ...v, elegidos: v.elegidos.filter((_, j) => j !== i) }))

  return (
    <div className="col-span-full rounded-lg border border-panel-border p-3 sm:p-4">
      <div className="text-sm text-slate-300 mb-2">📦 Productos del inventario <span className="text-slate-500">(se descuentan al guardar)</span></div>

      {usados.length > 0 && (
        <div className="mb-3 text-sm text-slate-400">
          Ya descontado: {usados.map(formatoUso).join(' · ')}
          <div className="text-xs text-slate-500">Para devolver algo, caja lo hace desde 👁️ Ver del pedido.</div>
        </div>
      )}

      {elegidos.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {elegidos.map((e, i) => {
            const p = productos.find((x) => x.id === e.producto_id)
            return (
              <li key={i} className="flex items-center gap-2 rounded-md bg-panel-bg px-3 py-2 text-sm">
                <span className="flex-1 min-w-0 truncate">{p?.nombre ?? 'Producto'} <b>× {e.cantidad}</b></span>
                <button type="button" onClick={() => quitar(i)} aria-label={`Quitar ${p?.nombre ?? 'producto'}`} className="text-slate-400 hover:text-red-400 text-lg leading-none">×</button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <select
          value={eleccion.producto_id}
          onChange={(e) => setEleccion({ ...eleccion, producto_id: e.target.value })}
          aria-label="Producto del inventario"
          className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
        >
          <option value="">Elige un producto...</option>
          {porUnidad.map((p) => {
            const quedan = p.existencia - elegidoDe(p.id)
            return <option key={p.id} value={p.id} disabled={quedan <= 0}>{p.nombre} — {quedan <= 0 ? 'agotado' : `quedan ${quedan}`}</option>
          })}
        </select>
        <input
          type="number" min="1" inputMode="numeric" aria-label="Cantidad"
          value={eleccion.cantidad}
          onChange={(e) => setEleccion({ ...eleccion, cantidad: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregar() } }}
          className="w-20 px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
        />
        <button type="button" onClick={agregar} disabled={!actual || !(cantidad > 0) || noAlcanza} className="px-3 py-2 rounded-lg border border-panel-orange text-panel-orange hover:bg-panel-orange/10 disabled:opacity-40">
          Agregar
        </button>
      </div>
      {noAlcanza && (
        <p className="mt-2 text-xs text-red-400">No alcanza: quedan {cantidadConUnidad(Math.max(0, disponible), actual.unidad)}. Avísale a caja.</p>
      )}
    </div>
  )
}
