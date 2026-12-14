import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/useAuth'
import { useEsAdmin } from './lib/admin'
import { useRol } from './lib/rol'
import { useOpcionesListas } from './lib/opciones'
import Login from './pages/Login'
import Restablecer from './pages/Restablecer'

// Cada pantalla se descarga solo cuando se abre (la primera carga es más liviana).
const Clientes = lazy(() => import('./pages/Clientes'))
const Pedidos = lazy(() => import('./pages/Pedidos'))
const Agenda = lazy(() => import('./pages/Agenda'))
const BuzonInterno = lazy(() => import('./pages/BuzonInterno'))
const Reportes = lazy(() => import('./pages/Reportes'))
const Caja = lazy(() => import('./pages/Caja'))
const Configuracion = lazy(() => import('./pages/Configuracion'))
const Inventario = lazy(() => import('./pages/Inventario'))
const Cuadre = lazy(() => import('./pages/Cuadre'))

const cargandoVista = <div className="min-h-screen flex items-center justify-center bg-panel-bg text-slate-400">Cargando...</div>

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  const opcionesListas = useOpcionesListas(user?.id) // tipos de trabajo y trabajadores

  if (loading) return cargandoVista
  if (!user) return <Navigate to="/login" replace />
  if (!opcionesListas) return cargandoVista
  return <Suspense fallback={cargandoVista}>{children}</Suspense>
}

// Solo el correo del dueño entra a Reportes; a los demás los manda a Clientes.
function AdminRoute({ children }) {
  const { esAdmin, cargando } = useEsAdmin()
  if (cargando) return cargandoVista
  if (!esAdmin) return <Navigate to="/clientes" replace />
  return children
}

// Pantalla de inicio según el rol: caja y el operador de impresión empiezan
// en Caja/Entregas; los demás, en Clientes.
function Inicio() {
  const { rol, cargando } = useRol()
  if (cargando) return cargandoVista
  return <Navigate to={rol === 'caja' || rol === 'operador' ? '/caja' : '/clientes'} replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/restablecer" element={<Restablecer />} />
      <Route path="/" element={<ProtectedRoute><Inicio /></ProtectedRoute>} />
      <Route path="/caja" element={<ProtectedRoute><Caja /></ProtectedRoute>} />
      <Route path="/clientes" element={<ProtectedRoute><Clientes /></ProtectedRoute>} />
      <Route path="/pedidos" element={<ProtectedRoute><Pedidos /></ProtectedRoute>} />
      <Route path="/cuadre" element={<ProtectedRoute><Cuadre /></ProtectedRoute>} />
      <Route path="/inventario" element={<ProtectedRoute><Inventario /></ProtectedRoute>} />
      <Route path="/agenda" element={<ProtectedRoute><Agenda /></ProtectedRoute>} />
      <Route path="/reportes" element={<ProtectedRoute><AdminRoute><Reportes /></AdminRoute></ProtectedRoute>} />
      <Route path="/configuracion" element={<ProtectedRoute><AdminRoute><Configuracion /></AdminRoute></ProtectedRoute>} />
      <Route path="/buzon" element={<ProtectedRoute><BuzonInterno /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
