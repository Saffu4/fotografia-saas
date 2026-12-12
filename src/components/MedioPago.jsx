import { MEDIOS, CUENTAS_TRANSFERENCIA } from '../lib/pagos'

// Selector del medio de pago: Efectivo / Transferencia (+ por dónde).
// valor = { medio: '' | 'efectivo' | 'transferencia', detalle: '' }
export default function MedioPago({ valor, onChange, compacto = false }) {
  const boton = (activo) => `px-3 ${compacto ? 'py-1.5' : 'py-2'} rounded-lg border text-sm font-medium ${activo ? 'border-panel-orange bg-panel-orange/15 text-white' : 'border-panel-border text-slate-300 hover:bg-white/5'}`
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Medio de pago">
      {Object.entries(MEDIOS).map(([k, m]) => (
        <button key={k} type="button" role="radio" aria-checked={valor.medio === k}
          onClick={() => onChange({ medio: k, detalle: k === 'transferencia' ? valor.detalle : '' })}
          className={boton(valor.medio === k)}>
          {m.icono} {m.nombre}
        </button>
      ))}
      {valor.medio === 'transferencia' && (
        <>
          {CUENTAS_TRANSFERENCIA.map((c) => (
            <button key={c} type="button" onClick={() => onChange({ ...valor, detalle: valor.detalle === c ? '' : c })}
              className={`px-2.5 py-1 rounded-full border text-xs ${valor.detalle === c ? 'border-sky-400 bg-sky-500/20 text-sky-100' : 'border-panel-border text-slate-400 hover:bg-white/5'}`}>
              {c}
            </button>
          ))}
          <input maxLength={40} placeholder="Otra cuenta" aria-label="Por dónde llegó la transferencia"
            value={CUENTAS_TRANSFERENCIA.includes(valor.detalle) ? '' : valor.detalle}
            onChange={(e) => onChange({ ...valor, detalle: e.target.value })}
            className="w-28 px-2 py-1 rounded-lg bg-panel-bg border border-panel-border text-xs" />
        </>
      )}
    </div>
  )
}
