// Listas compartidas entre Agenda y Pedidos.
// Tipos de trabajo y trabajadores se editan en la web (Configuración, solo
// admin). Los estados del pedido se cambian aquí.

// Días sin entregar a partir de los cuales un pedido se marca como atrasado.
export const DIAS_ATRASO = 15
// Estados de un pedido que todavía no se ha entregado (Impreso = listo para entregar).
export const ESTADOS_ACTIVOS = ['Pendiente', 'En edición', 'Cola de impresión', 'Impreso']

// Días desde la fecha del pedido (solo para pedidos que no se han entregado).
export function diasSinEntregar(pedido, hoy = new Date()) {
  if (!ESTADOS_ACTIVOS.includes(pedido.status) || !pedido.date) return null
  const [y, m, d] = pedido.date.split('-').map(Number)
  const inicio = new Date(y, m - 1, d)
  const base = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())
  return Math.max(0, Math.round((base - inicio) / 86400000))
}

// Si agregas un estado aquí, agrégalo también en la regla orders_estado_valido
// (supabase/migracion_2026-12_paso4_caja.sql).
export const ESTADOS_PEDIDO = ['Pendiente', 'En edición', 'Cola de impresión', 'Impreso', 'Entregado', 'Cancelado']

export const ESTADO_BADGE = {
  'Pendiente': 'bg-amber-500/15 text-amber-400',
  'En edición': 'bg-sky-500/15 text-sky-400',
  'Cola de impresión': 'bg-violet-500/15 text-violet-400',
  'Impreso': 'bg-cyan-500/15 text-cyan-400',
  'Entregado': 'bg-green-500/15 text-green-400',
  'Cancelado': 'bg-red-500/15 text-red-400',
}

// ---------- Listas configurables ----------
// Tipos de trabajo/categorías y trabajadores responsables. Desde el paso 5
// (supabase/migracion_2026-12_paso5_opciones.sql) se editan en la web, en
// Configuración, y llegan con aplicarOpciones(). Estos valores son el
// respaldo mientras cargan o si la tabla todavía no existe.

// Paleta de colores. Las clases van escritas completas para que Tailwind las
// incluya en el CSS final; la base de datos solo guarda la clave (orange…).
export const COLORES = {
  orange:  { nombre: 'Naranja',   chip: 'bg-orange-500/15 text-orange-300 border-orange-500/30',    dot: 'bg-orange-500' },
  amber:   { nombre: 'Ámbar',     chip: 'bg-amber-500/15 text-amber-300 border-amber-500/30',       dot: 'bg-amber-500' },
  yellow:  { nombre: 'Amarillo',  chip: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',    dot: 'bg-yellow-400' },
  lime:    { nombre: 'Lima',      chip: 'bg-lime-500/15 text-lime-300 border-lime-500/30',          dot: 'bg-lime-400' },
  emerald: { nombre: 'Verde',     chip: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', dot: 'bg-emerald-500' },
  teal:    { nombre: 'Verde azul', chip: 'bg-teal-500/15 text-teal-300 border-teal-500/30',         dot: 'bg-teal-400' },
  cyan:    { nombre: 'Cian',      chip: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',          dot: 'bg-cyan-400' },
  sky:     { nombre: 'Celeste',   chip: 'bg-sky-500/15 text-sky-300 border-sky-500/30',             dot: 'bg-sky-400' },
  blue:    { nombre: 'Azul',      chip: 'bg-blue-500/15 text-blue-300 border-blue-500/30',          dot: 'bg-blue-500' },
  indigo:  { nombre: 'Índigo',    chip: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',    dot: 'bg-indigo-400' },
  violet:  { nombre: 'Violeta',   chip: 'bg-violet-500/15 text-violet-300 border-violet-500/30',    dot: 'bg-violet-500' },
  fuchsia: { nombre: 'Fucsia',    chip: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30', dot: 'bg-fuchsia-500' },
  pink:    { nombre: 'Rosado',    chip: 'bg-pink-500/15 text-pink-300 border-pink-500/30',          dot: 'bg-pink-500' },
  rose:    { nombre: 'Rosa',      chip: 'bg-rose-500/15 text-rose-300 border-rose-500/30',          dot: 'bg-rose-500' },
  red:     { nombre: 'Rojo',      chip: 'bg-red-500/15 text-red-300 border-red-500/30',             dot: 'bg-red-500' },
  slate:   { nombre: 'Gris',      chip: 'bg-slate-500/15 text-slate-300 border-slate-500/30',       dot: 'bg-slate-400' },
}

// `solo`: 'pedidos' o 'agenda' si la categoría aplica únicamente en uno de los
// dos; sin `solo` aparece en ambos.
const CATEGORIAS_BASE = [
  { nombre: 'Fotoshow',    color: 'orange' },
  { nombre: 'Graduandos',  color: 'blue' },
  { nombre: 'Yudith',      color: 'pink' },
  { nombre: 'Gustavo',     color: 'emerald' },
  { nombre: 'Maye',        color: 'violet' },
  { nombre: 'Eventos',     color: 'yellow' },
  { nombre: 'Marquetería', color: 'rose', solo: 'pedidos' },
  { nombre: 'Sonido',      color: 'cyan', solo: 'agenda' },
]
const RESPONSABLES_BASE = ['Maye', 'Gustavo', 'Yudith', 'Julieth', 'Jhoanys', 'Fotoshow']

const conColor = (c) => {
  const k = COLORES[c.color] ?? COLORES.slate
  return { nombre: c.nombre, color: c.color, solo: c.solo ?? undefined, chip: k.chip, dot: k.dot }
}

// CATEGORIAS y RESPONSABLES: las activas (para elegir en listas).
// Las *_TODAS incluyen las ocultas, para seguir dando color y nombre a
// registros viejos.
export let CATEGORIAS = CATEGORIAS_BASE.map(conColor)
let CATEGORIAS_TODAS = CATEGORIAS
export let RESPONSABLES = [...RESPONSABLES_BASE]
let RESPONSABLES_TODOS = RESPONSABLES

// Recibe las filas de la tabla opciones (ya ordenadas) y reemplaza las listas.
// Si no hay filas de un tipo, se conservan los valores de respaldo.
export function aplicarOpciones(filas) {
  const cats = (filas ?? []).filter((f) => f.tipo === 'categoria')
  if (cats.length) {
    CATEGORIAS_TODAS = cats.map(conColor)
    CATEGORIAS = cats.filter((f) => f.activo !== false).map(conColor)
  }
  const resp = (filas ?? []).filter((f) => f.tipo === 'responsable')
  if (resp.length) {
    RESPONSABLES_TODOS = resp.map((f) => f.nombre)
    RESPONSABLES = resp.filter((f) => f.activo !== false).map((f) => f.nombre)
  }
}

// "maye " → "Maye"; un nombre que no está en la lista se deja como venía.
export function nombreResponsable(valor) {
  const v = (valor ?? '').trim()
  return RESPONSABLES_TODOS.find((r) => r.toLowerCase() === v.toLowerCase()) ?? v
}

export function opcionesResponsable(valorActual) {
  const v = nombreResponsable(valorActual)
  return v && !RESPONSABLES.includes(v) ? [...RESPONSABLES, v] : RESPONSABLES
}

export function categoriasPara(lugar) {
  return CATEGORIAS.filter((c) => !c.solo || c.solo === lugar)
}

const SIN_CATEGORIA = { nombre: '', chip: COLORES.slate.chip, dot: COLORES.slate.dot }

// Busca la categoría sin importar mayúsculas/tildes, para que los registros
// viejos escritos a mano ("yudith", "Judith", "graduandos ") también tomen color.
function normalizar(txt) {
  return (txt ?? '').toString().trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}
const ALIAS = { judith: 'yudith', graduando: 'graduandos', evento: 'eventos', estudio: 'fotoshow', photoshop: 'fotoshow', marqueteria: 'marqueteria', marco: 'marqueteria', marcos: 'marqueteria' }

export function categoriaDe(valor) {
  const n = normalizar(valor)
  return CATEGORIAS_TODAS.find((c) => normalizar(c.nombre) === n)
    ?? CATEGORIAS_TODAS.find((c) => normalizar(c.nombre) === ALIAS[n])
    ?? SIN_CATEGORIA
}

// "judith " -> "Yudith"; un valor que no es categoría se deja tal cual.
export function nombreCanonico(valor) {
  return categoriaDe(valor).nombre || (valor ?? '').trim()
}

// Opciones para un <select>: la lista fija + el valor actual si es uno viejo
// que no está en la lista (así no se pierde al editar).
export function opcionesCategoria(valorActual, lugar) {
  const nombres = categoriasPara(lugar).map((c) => c.nombre)
  if (valorActual && !nombres.includes(valorActual)) return [...nombres, valorActual]
  return nombres
}

// Fecha/hora LOCAL (Colombia) en formato de inputs. No usar toISOString()
// para esto: devuelve UTC y corre la hora 5 horas.
export function fechaLocalInput(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
export function horaLocalInput(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}
