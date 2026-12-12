import { useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import CampoDinero from './CampoDinero'
import { avisar } from './Avisos'
import { pesos } from '../lib/utilidades'
import { descuentoSugerido, motivoDeTipo, validarDescuento, valorNormal, formatoPct } from '../lib/descuentos'

// Caja / administrador: aplicar, cambiar o quitar el descuento de un pedido.
// El total lo calcula la base (valor normal − descuento) y guarda quién y cuándo.
export default function DescuentoPedido({ order, tipo, onSaved }) {
  const normal = valorNormal(order)
  const actual = Number(order.descuento || 0)
  const [abierto, setAbierto] = useState(false)
  const [monto, setMonto] = useState(actual || '')
  const [motivo, setMotivo] = useState(order.descuento_motivo ?? '')
  const [guardando, setGuardando] = useState(false)
  const sugerido = tipo ? descuentoSugerido(normal, tipo.descuento_pct) : 0

  async function guardar(nuevo, nuevoMotivo) {
    const error = validarDescuento({ subtotal: normal, descuento: nuevo, motivo: nuevoMotivo, abonado: order.advance })
    if (error) return avisar(error, 'error')
    setGuardando(true)
    const { error: e } = await supabase.from('orders')
      .update({ subtotal: normal, descuento: nuevo, descuento_motivo: nuevo > 0 ? nuevoMotivo.trim() : null })
      .eq('id', order.id)
    setGuardando(false)
    if (e) return avisar('No se guardó el descuento: ' + e.message, 'error')
    avisar(nuevo > 0 ? `Descuento de ${pesos(nuevo)} aplicado. Total: ${pesos(normal - nuevo)}` : 'Descuento quitado')
    setAbierto(false)
    onSaved()
  }

  if (!abierto) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        {actual > 0 ? (
          <span className="text-violet-200">🏷️ Descuento {pesos(actual)} <span className="text-slate-400">({order.descuento_motivo})</span></span>
        ) : sugerido > 0 ? (
          <span className="text-violet-200">🏷️ Cliente {tipo.nombre}: le corresponde {formatoPct(tipo.descuento_pct)} ({pesos(sugerido)})</span>
        ) : null}
        {sugerido > 0 && actual === 0 && (
          <button type="button" disabled={guardando} onClick={() => guardar(sugerido, motivoDeTipo(tipo))}
            className="px-3 py-1.5 rounded-lg bg-violet-600/30 text-violet-100 hover:bg-violet-600/40 disabled:opacity-50">
            Aplicar {formatoPct(tipo.descuento_pct)}
          </button>
        )}
        <button type="button" onClick={() => { setMonto(actual || ''); setMotivo(order.descuento_motivo ?? ''); setAbierto(true) }}
          className="text-xs text-violet-300 hover:underline">
          {actual > 0 ? 'Cambiar descuento' : sugerido > 0 ? 'Otro valor' : '🏷️ Aplicar descuento'}
        </button>
      </div>
    )
  }

  const n = Number(monto) || 0
  return (
    <div className="mb-4 rounded-lg border border-violet-500/40 bg-violet-500/10 p-3 text-sm space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-slate-300">Valor normal {pesos(normal)} − descuento</span>
        <div className="w-40"><CampoDinero autoFocus value={monto} onChange={setMonto} className="py-1.5 rounded-lg bg-panel-bg border border-panel-border" /></div>
        <span className="text-slate-300">= <b>{pesos(Math.max(0, normal - n))}</b></span>
      </div>
      {tipo && Number(tipo.descuento_pct) > 0 && (
        <button type="button" onClick={() => { setMonto(sugerido); if (!motivo.trim()) setMotivo(motivoDeTipo(tipo)) }} className="text-xs text-violet-300 hover:underline">
          Usar el {formatoPct(tipo.descuento_pct)} de {tipo.nombre} ({pesos(sugerido)})
        </button>
      )}
      <input maxLength={120} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (ej. Mayorista 10%, convenio colegio…)"
        className="w-full px-3 py-1.5 rounded-lg bg-panel-bg border border-panel-border" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={guardando} onClick={() => guardar(n, motivo)} className="px-3 py-1.5 rounded-lg bg-violet-600 font-medium hover:bg-violet-500 disabled:opacity-50">Guardar descuento</button>
        {actual > 0 && <button type="button" disabled={guardando} onClick={() => guardar(0, '')} className="px-3 py-1.5 rounded-lg border border-panel-border hover:bg-white/5">Quitar descuento</button>}
        <button type="button" onClick={() => setAbierto(false)} className="px-3 py-1.5 text-slate-400 hover:underline">Cancelar</button>
      </div>
    </div>
  )
}
