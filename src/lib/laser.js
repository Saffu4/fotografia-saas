// Corte láser: materiales que se compran en láminas y se descuentan por
// área (supabase/migracion_2026-12_paso14_corte_laser.sql).
// La existencia de esos productos está en cm²; aquí se convierte a láminas
// para mostrarla y se calcula el precio estándar de cada trabajo.

const numero = (n, dec = 0) => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: dec, minimumFractionDigits: 0 })

export const esPorArea = (p) => !!p?.por_area && Number(p.lamina_ancho) > 0 && Number(p.lamina_alto) > 0
export const areaLamina = (p) => esPorArea(p) ? Number(p.lamina_ancho) * Number(p.lamina_alto) : 0

// cm² → láminas (con 2 decimales)
export const aLaminas = (cm2, p) => areaLamina(p) ? Math.round((Number(cm2) / areaLamina(p)) * 100) / 100 : 0
// láminas → cm² (entero)
export const aCm2 = (laminas, p) => Math.round(Number(laminas || 0) * areaLamina(p))

// "1,94 láminas (55.800 cm²)" o, para cantidades chicas, "1.800 cm²"
export function formatoArea(cm2, p, { corto = false } = {}) {
  const l = aLaminas(cm2, p)
  const cm = `${numero(cm2)} cm²`
  if (corto || Math.abs(l) < 0.1) return Math.abs(l) < 0.1 ? cm : `${numero(l, 2)} lám.`
  return `${numero(l, 2)} ${Math.abs(l) === 1 ? 'lámina' : 'láminas'} (${cm})`
}

// Redondeo del precio estándar: hacia arriba, a los $100.
export const redondearPrecio = (n) => Math.ceil(Math.max(0, Number(n) || 0) / 100) * 100

// Precio de una línea: piezas × (área × (material + corte por cm²) + corte por pieza)
export function precioLinea(p, { ancho, alto, piezas }) {
  const a = Number(ancho) || 0
  const h = Number(alto) || 0
  const n = Math.trunc(Number(piezas) || 0)
  if (!esPorArea(p) || a <= 0 || h <= 0 || n <= 0) return null
  const area = a * h
  const areaTotal = Math.round(area * n)
  const material = area * n * Number(p.precio_cm2 || 0)
  const corte = n * Number(p.corte_pieza || 0) + area * n * Number(p.corte_cm2 || 0)
  const noCabe = !((a <= p.lamina_ancho && h <= p.lamina_alto) || (a <= p.lamina_alto && h <= p.lamina_ancho))
  return {
    area, areaTotal, piezas: n,
    material: Math.round(material), corte: Math.round(corte),
    total: redondearPrecio(material + corte),
    sinTarifa: Number(p.precio_cm2 || 0) === 0 && Number(p.corte_pieza || 0) === 0 && Number(p.corte_cm2 || 0) === 0,
    noCabe,
  }
}

// "3 pzs 30×20 cm Acrílico transparente 4 mm"
export function descripcionLinea(p, { ancho, alto, piezas }) {
  const n = Math.trunc(Number(piezas) || 0)
  return `${n} ${n === 1 ? 'pieza' : 'pzs'} ${numero(ancho, 1)}×${numero(alto, 1)} cm ${p?.nombre ?? ''}`.trim()
}

// Ejemplo para mostrar al configurar la tarifa: una pieza de 30 × 20 cm.
export const ejemploTarifa = (p) => precioLinea({ ...p, por_area: true, lamina_ancho: p.lamina_ancho || 120, lamina_alto: p.lamina_alto || 240 }, { ancho: 30, alto: 20, piezas: 1 })
