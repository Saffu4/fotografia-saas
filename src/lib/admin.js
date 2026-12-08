import { useRol } from './rol'

// Correos que pueden ver Reportes (y descargar respaldos).
// Se guardan como huella SHA-256 para que el correo no quede escrito en el
// código que descarga el navegador. Para agregar otro correo:
//   node -e "console.log(require('crypto').createHash('sha256').update('correo@ejemplo.com').digest('hex'))"
// y pega el resultado en la lista (o define VITE_ADMIN_EMAILS en Vercel,
// separados por coma).
const HUELLAS_ADMIN = [
  '03ebadd45e5ec0a8067d376779d368e610d67cbf69e92322cdc52069943c944c',
]

const EXTRA = (import.meta.env.VITE_ADMIN_EMAILS ?? '')
  .split(',').map((c) => c.trim().toLowerCase()).filter(Boolean)

async function huella(texto) {
  const datos = new TextEncoder().encode(texto)
  const hash = await crypto.subtle.digest('SHA-256', datos)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function esCorreoAdmin(correo) {
  const c = (correo ?? '').trim().toLowerCase()
  if (!c) return false
  if (EXTRA.includes(c)) return true
  return HUELLAS_ADMIN.includes(await huella(c))
}

// { esAdmin: true/false, cargando } según el rol de la cuenta (src/lib/rol.js).
// Sin la migración de roles, es admin solo el correo de la lista de arriba.
export function useEsAdmin() {
  const { esAdmin, cargando } = useRol()
  return { esAdmin, cargando }
}
