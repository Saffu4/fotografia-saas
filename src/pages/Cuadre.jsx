import { useEffect, useMemo, useState } from 'react'
import Layout from '../components/Layout'
import CampoDinero from '../components/CampoDinero'
import { avisar, confirmar } from '../components/Avisos'
import { supabase } from '../lib/supabaseClient'
import { useRol } from '../lib/rol'
import { pesos, aPesosNumero } from '../lib/utilidades'
import { MEDIOS } from '../lib/pagos'
import {
  TIPOS_SALIDA, hoyBogota, sumarDias, fechaLarga, cargarDia, esperado, historialCierres,
  filasContables, csvContable, movimientosRango, descargarTexto, cambiosDespuesDelCierre, efectoEfectivo,
} from '../lib/cuadre'

// Cuadre de caja diario (caja y administrador).
// Esperado en el cajón = base + abonos en efectivo − salidas.
// Al cerrar se guarda la foto del día y el día queda bloqueado.

const hora = (iso) => new Date(iso).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' })
const tarjeta = 'rounded-xl bg-panel-card border border-panel-border p-4'
const campo = 'px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange'

function Fila({ etiqueta, valor, signo, fuerte, color = '' }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${fuerte ? 'text-lg font-bold' : 'text-sm'}`}>
      <span className="text-slate-400">{etiqueta}</span>
      <span className={color}>{signo}{pesos(valor)}</span>
    </div>
  )
}

const ACCION = { nuevo: 'Abono agregado', cambio: 'Abono cambiado', borrado: 'Abono borrado' }
const medioCorto = (m) => (m ? MEDIOS[m]?.nombre ?? m : 'sin medio')

// Abonos arreglados después de cerrar: el cierre guardado no cambia, pero se
// muestra cuánto se movió el efectivo y cuánto debería haber ahora.
function CambiosDespues({ cambios, cierre, esperadoAhora }) {
  const efecto = efectoEfectivo(cambios)
  return (
    <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
      <div className="text-sm font-semibold text-amber-200">✏️ Cambios después del cierre ({cambios.length})</div>
      <ul className="space-y-1 text-xs text-slate-300">
        {cambios.map((c) => (
          <li key={c.id} className="flex flex-wrap gap-x-2">
            <span className="text-slate-500 w-14 whitespace-nowrap">{hora(c.hecho_en)}</span>
            <span>{ACCION[c.accion]}{c.pedido ? ` · #${c.pedido}` : ''}:</span>
            <span>
              {c.accion === 'nuevo' ? `${pesos(c.monto_despues)} (${medioCorto(c.medio_despues)})`
                : c.accion === 'borrado' ? `${pesos(c.monto_antes)} (${medioCorto(c.medio_antes)})`
                : `${pesos(c.monto_antes)} (${medioCorto(c.medio_antes)}) → ${pesos(c.monto_despues)} (${medioCorto(c.medio_despues)})`}
            </span>
          </li>
        ))}
      </ul>
      <div className="text-xs text-slate-300">
        Efectivo del día: {efecto === 0 ? 'sin cambio' : `${efecto > 0 ? '+' : '−'} ${pesos(Math.abs(efecto))}`}.
        {' '}Ahora debería haber <b>{pesos(esperadoAhora)}</b> (al cerrar: {pesos(cierre.efectivo_esperado)}).
      </div>
    </div>
  )
}

const fechaCorta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`

// Paso 18 agrega "queda en caja"; sin esa migración se cierra como antes.
async function cerrarCaja(args, queda) {
  const r = await supabase.rpc('cerrar_caja', { ...args, p_queda: queda })
  if (r.error && ['PGRST202', '42883'].includes(r.error.code)) return supabase.rpc('cerrar_caja', args)
  return r
}

export default function Cuadre() {
  const { puedeCobrar, esAdmin, cargando: cargandoRol } = useRol()
  const [fecha, setFecha] = useState(hoyBogota())
  const [dia, setDia] = useState(null) // resultado de cargarDia
  const [historial, setHistorial] = useState([])
  const [ocupado, setOcupado] = useState(false)
  const [salida, setSalida] = useState({ tipo: 'gasto', monto: '', concepto: '' })
  const [contado, setContado] = useState('')
  const [queda, setQueda] = useState('') // vacío = queda todo lo contado
  const [nota, setNota] = useState('')
  const hoy = hoyBogota()

  async function cargar(f = fecha) {
    const d = await cargarDia(f)
    if (d.error && !d.sinMigracion) avisar('No se pudo cargar la caja: ' + d.error.message, 'error')
    setDia(d)
    historialCierres().then((h) => setHistorial(h.cierres))
  }
  useEffect(() => { setDia(null); setContado(''); setNota(''); cargar(fecha) }, [fecha])

  const r = dia?.resumen
  const cierre = dia?.cierre
  const abierto = !cierre
  const esp = esperado(r)
  const nContado = aPesosNumero(contado)
  const diferencia = contado === '' ? null : nContado - esp
  const nQueda = queda === '' ? nContado : aPesosNumero(queda)
  const origen = r?.base_origen
  // Días entre el último cierre y este que nunca se cerraron.
  const diasSinCerrar = !cierre && origen?.tipo === 'cierre' ? Math.round((new Date(fecha) - new Date(origen.fecha)) / 864e5) - 1 : 0
  const cambios = useMemo(() => cambiosDespuesDelCierre(dia?.cambios, cierre), [dia, cierre])
  const efectivo = useMemo(() => (dia?.pagos ?? []).filter((p) => p.medio === 'efectivo'), [dia])
  const transferencias = useMemo(() => (dia?.pagos ?? []).filter((p) => p.medio === 'transferencia'), [dia])
  const sinMedio = useMemo(() => (dia?.pagos ?? []).filter((p) => !p.medio), [dia])
  const porCuenta = useMemo(() => {
    const m = {}
    for (const p of transferencias) { const k = p.medio_detalle || 'Sin cuenta'; m[k] = (m[k] ?? 0) + Number(p.amount) }
    return Object.entries(m)
  }, [transferencias])

  async function ejecutar(promesa, ok) {
    setOcupado(true)
    try {
      const { error } = await promesa
      if (error) { avisar(error.message, 'error'); return false }
      if (ok) avisar(ok)
      await cargar()
      return true
    } catch (e) {
      avisar('No se pudo completar: ' + (e?.message ?? e), 'error')
      return false
    } finally {
      setOcupado(false)
    }
  }

  async function agregarSalida(e) {
    e.preventDefault()
    const monto = aPesosNumero(salida.monto)
    if (!(monto > 0)) return avisar('Escribe el valor de la salida.', 'error')
    if (!salida.concepto.trim()) return avisar('Escribe el concepto (en qué se gastó).', 'error')
    // Una salida registrada hoy queda con la hora actual; en otro día, al mediodía de ese día.
    const datos = { tipo: salida.tipo, monto, concepto: salida.concepto.trim(), ...(fecha !== hoy ? { fecha: `${fecha}T12:00:00-05:00` } : {}) }
    if (await ejecutar(supabase.from('caja_salidas').insert(datos), `Salida de ${pesos(monto)} registrada`)) {
      setSalida({ tipo: salida.tipo, monto: '', concepto: '' })
    }
  }

  async function borrarSalida(s) {
    if (!(await confirmar(`¿Borrar la salida "${s.concepto}" de ${pesos(s.monto)}?`, { peligro: true, aceptar: 'Borrar' }))) return
    ejecutar(supabase.from('caja_salidas').delete().eq('id', s.id), 'Salida borrada')
  }

  const verificar = (p, si) => ejecutar(supabase.from('payments').update({ verificado_en: si ? new Date().toISOString() : null }).eq('id', p.id))
  const marcarMedio = (p, medio) => ejecutar(supabase.from('payments').update({ medio }).eq('id', p.id), `Abono marcado como ${MEDIOS[medio].nombre.toLowerCase()}`)

  async function cerrar() {
    if (contado === '') return avisar('Escribe cuánto efectivo contaste en el cajón.', 'error')
    if (sinMedio.length) return avisar(`Hay ${sinMedio.length} abono(s) sin medio de pago: márcalos primero.`, 'error')
    if ((r.mostrador_con_saldo ?? []).length) return avisar(`Hay pedidos de cliente de mostrador con saldo (${r.mostrador_con_saldo.map((m) => '#' + m.order_number).join(', ')}): cóbralos completos o pon el cliente real.`, 'error')
    if (nQueda < 0 || nQueda > nContado) return avisar('Lo que queda para mañana no puede ser más de lo contado.', 'error')
    if (diferencia !== 0 && !nota.trim()) return avisar(`${diferencia < 0 ? 'Faltan' : 'Sobran'} ${pesos(Math.abs(diferencia))}: escribe una nota explicando por qué.`, 'error')
    const pendientes = transferencias.filter((p) => !p.verificado_en).length
    const texto = [
      `Cerrar la caja del ${fechaLarga(fecha)}.`,
      `Esperado ${pesos(esp)} · contado ${pesos(nContado)}${diferencia ? ` · ${diferencia < 0 ? 'faltan' : 'sobran'} ${pesos(Math.abs(diferencia))}` : ' · cuadra exacto'}.`,
      `Queda en caja para mañana: ${pesos(nQueda)}${nQueda < nContado ? ` (se retiran ${pesos(nContado - nQueda)})` : ''}.`,
      pendientes ? `Ojo: ${pendientes} transferencia(s) sin verificar.` : '',
      'Después de cerrar, las salidas quedan bloqueadas. Los abonos se pueden arreglar y cada cambio queda anotado.',
    ].filter(Boolean).join('\n')
    if (!(await confirmar(texto, { titulo: 'Cerrar caja', aceptar: 'Cerrar caja' }))) return
    const args = { p_fecha: fecha, p_contado: nContado, p_nota: nota.trim() || null }
    if (await ejecutar(cerrarCaja(args, nQueda), 'Caja cerrada')) {
      setContado(''); setNota(''); setQueda('')
    }
  }

  async function reabrir() {
    if (!(await confirmar(`¿Reabrir la caja del ${fechaLarga(fecha)}? Se borra el cierre y se pueden volver a cambiar abonos y salidas de ese día.`, { titulo: 'Reabrir caja', aceptar: 'Reabrir' }))) return
    ejecutar(supabase.rpc('reabrir_caja', { p_fecha: fecha }), 'Caja reabierta')
  }

  async function exportar(mes) {
    setOcupado(true)
    const desde = mes ? `${fecha.slice(0, 7)}-01` : fecha
    const dias = mes ? new Date(Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)), 0)).getUTCDate() : 1
    const m = await movimientosRango(desde, dias)
    setOcupado(false)
    if (m.error) return avisar('No se pudo exportar: ' + m.error.message, 'error')
    const filas = filasContables(m.pagos, m.salidas)
    if (!filas.length) return avisar('No hay movimientos para exportar.')
    descargarTexto(csvContable(filas), mes ? `Caja ${fecha.slice(0, 7)}.csv` : `Caja ${fecha}.csv`)
    avisar(`Exportados ${filas.length} movimientos`)
  }

  if (!cargandoRol && !puedeCobrar) {
    return <Layout title="Cuadre de caja" showStats={false}><p className="text-slate-400">Solo caja y el administrador hacen el cuadre.</p></Layout>
  }

  return (
    <Layout title="Cuadre de caja" showStats={false}>
      {/* Día */}
      <div className="flex flex-wrap items-center gap-2 mb-5">
        <button onClick={() => setFecha(sumarDias(fecha, -1))} aria-label="Día anterior" className="px-3 py-2 rounded-lg border border-panel-border hover:bg-white/5">◀</button>
        <input type="date" value={fecha} max={hoy} onChange={(e) => e.target.value && setFecha(e.target.value)} className={campo} aria-label="Fecha" />
        <button onClick={() => setFecha(sumarDias(fecha, 1))} disabled={fecha >= hoy} aria-label="Día siguiente" className="px-3 py-2 rounded-lg border border-panel-border hover:bg-white/5 disabled:opacity-30">▶</button>
        {fecha !== hoy && <button onClick={() => setFecha(hoy)} className="px-3 py-2 rounded-lg border border-panel-border text-sm hover:bg-white/5">Hoy</button>}
        <span className="text-slate-300">{fechaLarga(fecha)}</span>
        {dia && !dia.sinMigracion && (
          <span className={`ml-auto rounded-full px-3 py-1 text-xs font-semibold ${abierto ? 'bg-amber-500/15 text-amber-300' : 'bg-green-500/15 text-green-300'}`}>
            {abierto ? 'Abierta' : `Cerrada ${new Date(cierre.cerrado_en).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`}
          </span>
        )}
      </div>

      {dia?.sinMigracion && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          El cuadre de caja todavía no está activado en la base de datos (falta el paso 15).
        </div>
      )}
      {!dia ? <p className="text-slate-400">Cargando...</p> : !dia.sinMigracion && r && (
        <div className="grid gap-5 lg:grid-cols-3">
          {/* Columna izquierda: resumen y cierre */}
          <div className="space-y-5 lg:col-span-1">
            <div className={`${tarjeta} space-y-2`}>
              <div className="text-sm font-semibold mb-1">💵 Efectivo en el cajón</div>
              <Fila
                etiqueta={origen?.tipo === 'cierre' && !cierre ? `Base (quedó el ${fechaCorta(origen.fecha)})` : 'Base (sencillo)'}
                valor={cierre ? cierre.base : r.base}
              />
              <Fila etiqueta={`Abonos en efectivo (${efectivo.length})`} valor={cierre ? cierre.efectivo_cobrado : r.efectivo_cobrado} signo="+ " color="text-green-400" />
              <Fila etiqueta="Salidas" valor={cierre ? cierre.salidas : r.salidas} signo="− " color="text-red-300" />
              <div className="border-t border-panel-border pt-2">
                <Fila etiqueta="Debe haber" valor={cierre ? cierre.efectivo_esperado : esp} fuerte />
              </div>
              {diasSinCerrar > 0 && (
                <p className="text-xs text-amber-300">
                  El último cierre fue el {fechaCorta(origen.fecha)}: {diasSinCerrar === 1 ? 'hay 1 día' : `hay ${diasSinCerrar} días`} sin cerrar en medio.
                  Ciérralos en orden para que la base de cada día sea la correcta.
                </p>
              )}
              {Number(r.base) === 0 && !cierre && origen?.tipo !== 'cierre' && (
                <p className="text-xs text-amber-300">La base está en $0. {esAdmin ? 'Ponla en Configuración → Base de caja.' : 'El administrador la pone en Configuración.'}</p>
              )}
            </div>

            {cierre ? (
              <div className={`${tarjeta} space-y-2`}>
                <div className="text-sm font-semibold">🔒 Cierre</div>
                <Fila etiqueta="Contado" valor={cierre.efectivo_contado} />
                <div className={`flex justify-between text-lg font-bold ${Number(cierre.diferencia) === 0 ? 'text-green-400' : Number(cierre.diferencia) < 0 ? 'text-red-400' : 'text-amber-300'}`}>
                  <span>{Number(cierre.diferencia) === 0 ? 'Cuadró exacto' : Number(cierre.diferencia) < 0 ? 'Faltaron' : 'Sobraron'}</span>
                  <span>{pesos(Math.abs(cierre.diferencia))}</span>
                </div>
                {cierre.queda_en_caja != null && (
                  <Fila
                    etiqueta={Number(cierre.queda_en_caja) < Number(cierre.efectivo_contado) ? `Quedó para mañana (se retiraron ${pesos(cierre.efectivo_contado - cierre.queda_en_caja)})` : 'Quedó para mañana'}
                    valor={cierre.queda_en_caja}
                  />
                )}
                {cierre.nota && <p className="text-sm text-slate-300">📝 {cierre.nota}</p>}
                <p className="text-xs text-slate-500">Transferencias del día: {pesos(cierre.transferencias)}{cierre.transf_sin_verificar ? ` · ${cierre.transf_sin_verificar} sin verificar al cerrar` : ''}</p>
                {cambios.length > 0 && <CambiosDespues cambios={cambios} cierre={cierre} esperadoAhora={esp} />}
                {esAdmin && <button onClick={reabrir} disabled={ocupado} className="mt-1 text-xs text-amber-300 hover:underline">Reabrir este día</button>}
              </div>
            ) : (
              <div className={`${tarjeta} space-y-3`}>
                <div className="text-sm font-semibold">🧮 Cerrar caja</div>
                <div>
                  <label className="block text-xs mb-1 text-slate-400">Efectivo contado en el cajón (con la base)</label>
                  <CampoDinero value={contado} onChange={setContado} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
                </div>
                {diferencia !== null && (
                  <div className={`text-sm font-semibold ${diferencia === 0 ? 'text-green-400' : diferencia < 0 ? 'text-red-400' : 'text-amber-300'}`}>
                    {diferencia === 0 ? '✓ Cuadra exacto' : `${diferencia < 0 ? 'Faltan' : 'Sobran'} ${pesos(Math.abs(diferencia))}`}
                  </div>
                )}
                {diferencia !== null && diferencia !== 0 && (
                  <input value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="¿Por qué? (obligatorio si no cuadra)" className={`${campo} w-full text-sm`} />
                )}
                {sinMedio.length > 0 && <p className="text-xs text-amber-300">Hay {sinMedio.length} abono(s) sin medio de pago: márcalos abajo antes de cerrar.</p>}
                {(r.mostrador_con_saldo ?? []).length > 0 && (
                  <p className="text-xs text-amber-300">
                    🧾 Pedidos de cliente de mostrador con saldo: {r.mostrador_con_saldo.map((m) => `#${m.order_number} (${pesos(m.balance)})`).join(', ')}.
                    Cóbralos completos o cambia el cliente por el real antes de cerrar.
                  </p>
                )}
                {contado !== '' && (
                  <div>
                    <label className="block text-xs mb-1 text-slate-400">Queda en caja para mañana (la base de mañana)</label>
                    <CampoDinero value={queda === '' ? nContado : queda} onChange={setQueda} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
                    <p className="mt-1 text-xs text-slate-500">
                      {nQueda < nContado ? `Se retiran ${pesos(nContado - nQueda)} al cerrar.` : 'Por defecto queda todo lo contado. Si se saca plata al cerrar, escribe lo que queda.'}
                    </p>
                  </div>
                )}
                <button onClick={cerrar} disabled={ocupado} className="w-full px-4 py-2.5 rounded-lg bg-panel-orange font-semibold hover:bg-orange-600 disabled:opacity-50">Cerrar caja</button>
              </div>
            )}

            <div className={`${tarjeta} space-y-2`}>
              <div className="text-sm font-semibold">📤 Para la contabilidad</div>
              <p className="text-xs text-slate-400">Ingresos (abonos) y egresos (salidas) en un archivo que abre Excel.</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => exportar(false)} disabled={ocupado} className="px-3 py-1.5 rounded-lg border border-panel-border text-sm hover:bg-white/5">Exportar el día</button>
                <button onClick={() => exportar(true)} disabled={ocupado} className="px-3 py-1.5 rounded-lg border border-panel-border text-sm hover:bg-white/5">Exportar el mes</button>
              </div>
            </div>
          </div>

          {/* Columna derecha: detalle */}
          <div className="space-y-5 lg:col-span-2">
            {sinMedio.length > 0 && (
              <div className={`${tarjeta} border-amber-500/40`}>
                <div className="text-sm font-semibold text-amber-300 mb-2">Abonos sin medio de pago ({sinMedio.length})</div>
                <ul className="divide-y divide-panel-border/60 text-sm">
                  {sinMedio.map((p) => (
                    <li key={p.id} className="py-2 flex flex-wrap items-center gap-2">
                      <span className="text-slate-400 w-20 whitespace-nowrap">{hora(p.payment_date)}</span>
                      <span className="flex-1 min-w-0 truncate">#{p.orders?.order_number} {p.orders?.clients?.name}</span>
                      <b>{pesos(p.amount)}</b>
                      {abierto && Object.entries(MEDIOS).map(([k, m]) => (
                        <button key={k} disabled={ocupado} onClick={() => marcarMedio(p, k)} className="px-2 py-1 rounded-md border border-panel-border text-xs hover:bg-white/5">{m.icono} {m.nombre}</button>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className={tarjeta}>
              <div className="flex items-center justify-between mb-2">
                <div className="text-sm font-semibold">🧾 Salidas de efectivo</div>
                <span className="text-sm text-red-300">− {pesos(r.salidas)}</span>
              </div>
              {abierto && (
                <form onSubmit={agregarSalida} className="flex flex-wrap gap-2 mb-3">
                  <select value={salida.tipo} onChange={(e) => setSalida({ ...salida, tipo: e.target.value })} aria-label="Tipo de salida" className={`${campo} text-sm`}>
                    {Object.entries(TIPOS_SALIDA).map(([k, t]) => <option key={k} value={k}>{t.icono} {t.nombre}</option>)}
                  </select>
                  <div className="w-36"><CampoDinero value={salida.monto} onChange={(v) => setSalida((s) => ({ ...s, monto: v }))} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" /></div>
                  <input value={salida.concepto} maxLength={200} onChange={(e) => setSalida({ ...salida, concepto: e.target.value })} placeholder="Concepto (ej. domicilio, tinta, consignación)" aria-label="Concepto" className={`${campo} flex-1 min-w-[180px] text-sm`} />
                  <button disabled={ocupado} className="px-4 py-2 rounded-lg bg-panel-orange text-sm font-medium hover:bg-orange-600 disabled:opacity-50">+ Registrar</button>
                </form>
              )}
              {dia.salidas.length === 0 ? <p className="text-sm text-slate-500">No hay salidas este día.</p> : (
                <ul className="divide-y divide-panel-border/60 text-sm">
                  {dia.salidas.map((s) => (
                    <li key={s.id} className="py-2 flex items-center gap-2">
                      <span className="text-slate-400 w-20 whitespace-nowrap">{hora(s.fecha)}</span>
                      <span>{TIPOS_SALIDA[s.tipo]?.icono}</span>
                      <span className="flex-1 min-w-0 truncate">{s.concepto} <span className="text-xs text-slate-500">· {TIPOS_SALIDA[s.tipo]?.nombre}</span></span>
                      <b className="text-red-300">{pesos(s.monto)}</b>
                      {abierto && <button onClick={() => borrarSalida(s)} disabled={ocupado} aria-label={`Borrar salida ${s.concepto}`} className="text-slate-500 hover:text-red-400">🗑️</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className={tarjeta}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="text-sm font-semibold">🏦 Transferencias ({transferencias.length})</div>
                <span className="text-sm">{pesos(r.transferencias)}</span>
              </div>
              {porCuenta.length > 0 && <p className="text-xs text-slate-400 mb-2">{porCuenta.map(([k, v]) => `${k} ${pesos(v)}`).join(' · ')}</p>}
              {transferencias.length === 0 ? <p className="text-sm text-slate-500">No hay transferencias este día.</p> : (
                <ul className="divide-y divide-panel-border/60 text-sm">
                  {transferencias.map((p) => (
                    <li key={p.id} className="py-2 flex items-center gap-2">
                      <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                        <input type="checkbox" checked={!!p.verificado_en} disabled={ocupado} onChange={(e) => verificar(p, e.target.checked)} aria-label={`Verificada: pedido ${p.orders?.order_number}`} />
                        <span className="text-slate-400 w-20 whitespace-nowrap">{hora(p.payment_date)}</span>
                        <span className="truncate">#{p.orders?.order_number} {p.orders?.clients?.name} <span className="text-xs text-slate-500">· {p.medio_detalle || 'sin cuenta'}</span></span>
                      </label>
                      <b className={p.verificado_en ? 'text-green-400' : ''}>{pesos(p.amount)}</b>
                    </li>
                  ))}
                </ul>
              )}
              {transferencias.some((p) => !p.verificado_en) && <p className="mt-2 text-xs text-slate-500">Marca cada una cuando la veas en Nequi o en el banco.</p>}
            </div>

            <details className={tarjeta}>
              <summary className="cursor-pointer text-sm font-semibold">💵 Abonos en efectivo ({efectivo.length}) · {pesos(r.efectivo_cobrado)}</summary>
              <ul className="mt-2 divide-y divide-panel-border/60 text-sm">
                {efectivo.map((p) => (
                  <li key={p.id} className="py-2 flex items-center gap-2">
                    <span className="text-slate-400 w-20 whitespace-nowrap">{hora(p.payment_date)}</span>
                    <span className="flex-1 min-w-0 truncate">#{p.orders?.order_number} {p.orders?.clients?.name}</span>
                    <b>{pesos(p.amount)}</b>
                  </li>
                ))}
              </ul>
            </details>

            {historial.length > 0 && (
              <div className={tarjeta}>
                <div className="text-sm font-semibold mb-2">📅 Últimos cierres</div>
                <ul className="divide-y divide-panel-border/60 text-sm">
                  {historial.map((c) => (
                    <li key={c.fecha}>
                      <button onClick={() => setFecha(c.fecha)} className={`w-full py-2 flex items-center gap-3 text-left hover:bg-white/5 ${c.fecha === fecha ? 'text-panel-orange' : ''}`}>
                        <span className="w-28 capitalize">{new Date(`${c.fecha}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>
                        <span className="text-slate-400 flex-1">esperado {pesos(c.efectivo_esperado)} · contado {pesos(c.efectivo_contado)}</span>
                        <b className={Number(c.diferencia) === 0 ? 'text-green-400' : Number(c.diferencia) < 0 ? 'text-red-400' : 'text-amber-300'}>
                          {Number(c.diferencia) === 0 ? '✓' : `${Number(c.diferencia) < 0 ? '−' : '+'}${pesos(Math.abs(c.diferencia))}`}
                        </b>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  )
}
