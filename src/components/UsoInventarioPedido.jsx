import { useEffect, useState } from 'react'
import { movimientosDePedido, usoPorProducto, registrarMovimiento, mensajeInventario, formatoUso } from '../lib/inventario'
import { esPorArea } from '../lib/laser'
import { avisar } from './Avisos'

// En el detalle del pedido: qué productos del inventario se usaron.
// Caja y el administrador pueden devolver (si el cliente no se lo llevó o
// se registró de más): la cantidad vuelve al inventario.
export default function UsoInventarioPedido({ orderId, puedeDevolver }) {
  const [usados, setUsados] = useState(null)
  const [devolviendo, setDevolviendo] = useState(null) // { producto_id, cantidad }
  const [guardando, setGuardando] = useState(false)

  async function cargar() {
    const r = await movimientosDePedido(orderId)
    setUsados(r.error ? [] : usoPorProducto(r.movimientos))
  }
  useEffect(() => { cargar() }, [orderId])

  if (!usados?.length) return null

  async function devolver(u) {
    const n = Math.trunc(Number(devolviendo.cantidad))
    if (!(n > 0) || n > u.cantidad) return avisar(`Puedes devolver entre 1 y ${u.cantidad}${esPorArea(u) ? ' cm²' : ''}.`, 'error')
    setGuardando(true)
    const { error } = await registrarMovimiento({ producto_id: u.producto_id, tipo: 'devolucion', cantidad: n, order_id: orderId, nota: 'Devuelto desde el pedido' })
    setGuardando(false)
    if (error) return avisar(mensajeInventario(error), 'error')
    avisar(`${u.nombre}: ${n} de vuelta al inventario`)
    setDevolviendo(null)
    cargar()
  }

  return (
    <div>
      <div className="text-slate-400 mt-3">📦 Productos usados</div>
      <ul className="space-y-1">
        {usados.map((u) => (
          <li key={u.producto_id}>
            <div className="flex items-center gap-2">
              <span className="flex-1">{formatoUso(u)}</span>
              {puedeDevolver && devolviendo?.producto_id !== u.producto_id && (
                <button onClick={() => setDevolviendo({ producto_id: u.producto_id, cantidad: u.cantidad })} className="text-xs text-violet-300 hover:underline">↩ Devolver</button>
              )}
            </div>
            {devolviendo?.producto_id === u.producto_id && (
              <div className="mt-1 flex items-center gap-2">
                <input type="number" min="1" max={u.cantidad} inputMode="numeric" aria-label="Cantidad a devolver" value={devolviendo.cantidad}
                  onChange={(e) => setDevolviendo({ ...devolviendo, cantidad: e.target.value })}
                  className={`${esPorArea(u) ? 'w-24' : 'w-16'} px-2 py-1 rounded-md bg-panel-bg border border-panel-border`} />
                {esPorArea(u) && <span className="text-xs text-slate-400">cm²</span>}
                <button disabled={guardando} onClick={() => devolver(u)} className="px-2.5 py-1 rounded-md bg-violet-600/30 text-violet-200 text-xs disabled:opacity-50">Devolver al inventario</button>
                <button onClick={() => setDevolviendo(null)} className="text-xs text-slate-400 hover:underline">Cancelar</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
