import { formatoPct } from '../lib/descuentos'

// Etiqueta del tipo de cliente: "🏷️ Mayorista · 10%".
export default function TipoClienteBadge({ tipo, className = '' }) {
  if (!tipo) return null
  const pct = Number(tipo.descuento_pct) > 0 ? ` · ${formatoPct(tipo.descuento_pct)}` : ''
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-medium text-violet-200 ${className}`}>
      🏷️ {tipo.nombre}{pct}
    </span>
  )
}
