import { useEffect, useMemo } from 'react'
import { pesos } from '../lib/utilidades'
import { esPorArea, precioLinea, descripcionLinea, formatoArea, aLaminas } from '../lib/laser'

// Calculadora de corte láser dentro del pedido: material + medida + piezas
// → precio con la tarifa estándar del material, y el área que se descontará
// del inventario al guardar. El total del pedido se llena solo con el
// resultado (se puede corregir a mano después).
//
// lineas = [{ producto_id, ancho, alto, piezas }]
export const lineaVacia = () => ({ producto_id: '', ancho: '', alto: '', piezas: 1 })

// Resumen para el formulario: total, items de inventario (cm²) y descripción.
export function resumenLaser(lineas, productos) {
  let total = 0
  const items = []
  const textos = []
  for (const l of lineas ?? []) {
    const p = productos.find((x) => x.id === l.producto_id)
    const r = p && precioLinea(p, l)
    if (!r) continue
    total += r.total
    items.push({ producto_id: p.id, cantidad: r.areaTotal })
    textos.push(descripcionLinea(p, l))
  }
  return { total, items, descripcion: textos.length ? `Corte láser: ${textos.join('; ')}` : '' }
}

export default function CorteLaser({ productos, lineas, onChange, onTotal }) {
  const materiales = useMemo(() => productos.filter((p) => esPorArea(p) && p.activo !== false), [productos])
  const resumen = useMemo(() => resumenLaser(lineas, productos), [lineas, productos])

  // El total del pedido sigue al de la calculadora cada vez que este cambia.
  useEffect(() => { if (resumen.total > 0) onTotal(resumen.total) }, [resumen.total])

  if (materiales.length === 0) return null
  const cambiar = (i, cambios) => onChange(lineas.map((l, j) => (j === i ? { ...l, ...cambios } : l)))
  const usadoDe = (id) => lineas.reduce((s, l) => {
    const p = productos.find((x) => x.id === l.producto_id)
    const r = p && l.producto_id === id ? precioLinea(p, l) : null
    return s + (r ? r.areaTotal : 0)
  }, 0)
  const campo = 'px-2 py-1.5 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-sky-400'

  return (
    <div className="col-span-full rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm text-sky-200">✂️ Corte láser <span className="text-slate-500">(precio estándar y descuenta el material)</span></div>
        {lineas.length === 0 && (
          <button type="button" onClick={() => onChange([lineaVacia()])} className="px-3 py-1.5 rounded-lg border border-sky-400/60 text-sky-200 text-sm hover:bg-sky-500/10">+ Calcular corte</button>
        )}
      </div>

      {lineas.map((l, i) => {
        const p = materiales.find((x) => x.id === l.producto_id) ?? productos.find((x) => x.id === l.producto_id)
        const r = p ? precioLinea(p, l) : null
        const falta = p && usadoDe(p.id) > p.existencia
        return (
          <div key={i} className="rounded-md bg-panel-bg/60 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select aria-label="Material" value={l.producto_id} onChange={(e) => cambiar(i, { producto_id: e.target.value })} className={`${campo} flex-1 min-w-[180px]`}>
                <option value="">Material...</option>
                {materiales.map((m) => <option key={m.id} value={m.id}>{m.nombre} — quedan {aLaminas(m.existencia, m).toLocaleString('es-CO')} lám.</option>)}
              </select>
              <input aria-label="Ancho (cm)" type="number" min="0.1" step="0.1" inputMode="decimal" placeholder="Ancho" value={l.ancho} onChange={(e) => cambiar(i, { ancho: e.target.value })} className={`${campo} w-20`} />
              <span className="text-slate-500">×</span>
              <input aria-label="Alto (cm)" type="number" min="0.1" step="0.1" inputMode="decimal" placeholder="Alto" value={l.alto} onChange={(e) => cambiar(i, { alto: e.target.value })} className={`${campo} w-20`} />
              <span className="text-slate-500">cm ·</span>
              <input aria-label="Piezas" type="number" min="1" step="1" inputMode="numeric" value={l.piezas} onChange={(e) => cambiar(i, { piezas: e.target.value })} className={`${campo} w-16`} />
              <span className="text-slate-500">pzs</span>
              <button type="button" aria-label="Quitar línea" onClick={() => onChange(lineas.filter((_, j) => j !== i))} className="ml-auto text-slate-400 hover:text-red-400 text-lg leading-none">×</button>
            </div>
            {r && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="text-slate-400">Material {pesos(r.material)} + corte {pesos(r.corte)}</span>
                <span className="text-slate-400">· usa {formatoArea(r.areaTotal, p)}</span>
                <span className="ml-auto text-sm font-semibold text-sky-100">{pesos(r.total)}</span>
              </div>
            )}
            {r?.sinTarifa && <p className="text-xs text-amber-300">Este material no tiene tarifa: el administrador la pone en Inventario → ✏️.</p>}
            {r?.noCabe && <p className="text-xs text-amber-300">La pieza es más grande que la lámina ({Number(p.lamina_ancho)}×{Number(p.lamina_alto)} cm).</p>}
            {falta && <p className="text-xs text-red-400">No alcanza el material: quedan {formatoArea(p.existencia, p)}. Avísale a caja.</p>}
          </div>
        )
      })}

      {lineas.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => onChange([...lineas, lineaVacia()])} className="text-sm text-sky-300 hover:underline">+ Otra pieza / material</button>
          {resumen.total > 0 && <span className="ml-auto text-sm text-slate-300">Corte láser: <b className="text-sky-100">{pesos(resumen.total)}</b> <span className="text-xs text-slate-500">(va al valor del pedido)</span></span>}
        </div>
      )}
    </div>
  )
}
