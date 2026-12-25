-- ============================================================
-- Migración diciembre 2026 — Paso 18: la base de caja sale del cierre anterior.
-- Requiere los pasos 15 y 16. Se puede correr más de una vez. No borra datos.
--
-- Antes la base era un valor fijo (Configuración → Base de caja, hoy en $0), y
-- el dinero que quedaba en el cajón de un día aparecía como sobrante al día
-- siguiente. Ahora:
--  * Al cerrar, caja anota cuánto queda en el cajón para mañana (por defecto,
--    todo lo contado; si el dueño se lleva una parte, se escribe lo que queda).
--  * La base de un día es lo que quedó en el último cierre anterior. Si no hay
--    ningún cierre antes, se usa la base de Configuración.
--  * Los cierres que ya existen toman como "queda" lo que se contó.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.mostrador_con_saldo(date)') is null then
    raise exception 'Primero corre el paso 16 (cliente de mostrador).';
  end if;
end $$;

alter table public.cierres_caja add column if not exists queda_en_caja numeric(12,2);
update public.cierres_caja set queda_en_caja = efectivo_contado where queda_en_caja is null;

-- Base de un día: lo que quedó en el último cierre anterior.
create or replace function public.base_del_dia(p_fecha date)
returns json
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select json_build_object('base', coalesce(c.queda_en_caja, c.efectivo_contado),
                              'origen', json_build_object('tipo', 'cierre', 'fecha', c.fecha))
       from public.cierres_caja c where c.fecha < p_fecha order by c.fecha desc limit 1),
    json_build_object('base', coalesce((select (valor #>> '{}')::numeric from public.ajustes where clave = 'base_caja'), 0),
                      'origen', json_build_object('tipo', 'configurada'))
  )
$$;
revoke all on function public.base_del_dia(date) from public, anon, authenticated;

-- La versión anterior (3 parámetros) se reemplaza por la de 4.
drop function if exists public.cerrar_caja(date, numeric, text);

create or replace function public.resumen_caja(p_fecha date)
returns json
language plpgsql stable security definer
set search_path = public
as $$
declare
  r json;
begin
  if not public.puede_cobrar() then
    raise exception 'Solo caja o el administrador.' using errcode = '42501';
  end if;
  select json_build_object(
    'fecha', p_fecha,
    'base', (public.base_del_dia(p_fecha)->>'base')::numeric,
    'base_origen', public.base_del_dia(p_fecha)->'origen',
    'efectivo_cobrado', coalesce(sum(p.amount) filter (where p.medio = 'efectivo'), 0),
    'transferencias', coalesce(sum(p.amount) filter (where p.medio = 'transferencia'), 0),
    'sin_medio', coalesce(sum(p.amount) filter (where p.medio is null), 0),
    'abonos_sin_medio', count(*) filter (where p.medio is null),
    'transf_sin_verificar', count(*) filter (where p.medio = 'transferencia' and p.verificado_en is null),
    'abonos', count(*),
    'salidas', coalesce((select sum(monto) from public.caja_salidas s where public.dia_bogota(s.fecha) = p_fecha), 0),
    'mostrador_con_saldo', public.mostrador_con_saldo(p_fecha)
  ) into r
  from public.payments p
  where public.dia_bogota(p.payment_date) = p_fecha;
  return r;
end $$;

create or replace function public.cerrar_caja(p_fecha date, p_contado numeric, p_nota text default null, p_queda numeric default null)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  r json;
  base numeric; cobrado numeric; salidas numeric; esperado numeric; dif numeric; queda numeric;
begin
  if not public.puede_cobrar() then
    raise exception 'Solo caja o el administrador cierran la caja.' using errcode = '42501';
  end if;
  if p_fecha > public.dia_bogota(now()) then
    raise exception 'No se puede cerrar un día que no ha llegado.' using errcode = '23514';
  end if;
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste en el cajón.' using errcode = '23514';
  end if;
  -- Bloquea el día mientras se cierra (dos cierres al tiempo).
  perform pg_advisory_xact_lock(hashtext('cierre_caja'), (p_fecha - date '2000-01-01'));
  if public.dia_cerrado(p_fecha) then
    raise exception 'La caja del % ya está cerrada.', to_char(p_fecha, 'DD/MM/YYYY') using errcode = '23505';
  end if;
  r := public.resumen_caja(p_fecha);
  if (r->>'abonos_sin_medio')::int > 0 then
    raise exception 'Hay % abono(s) de ese día sin medio de pago: márcalos antes de cerrar.', r->>'abonos_sin_medio' using errcode = '23514';
  end if;
  if json_array_length(r->'mostrador_con_saldo') > 0 then
    raise exception 'Hay pedidos de Cliente de mostrador con saldo (%): cóbralos completos o cambia el cliente por el real antes de cerrar.',
      (select string_agg('#' || (e->>'order_number'), ', ') from json_array_elements(r->'mostrador_con_saldo') e)
      using errcode = '23514';
  end if;
  queda := coalesce(p_queda, p_contado);
  if queda < 0 or queda > p_contado then
    raise exception 'Lo que queda en caja para mañana debe estar entre $0 y lo contado.' using errcode = '23514';
  end if;
  base := (r->>'base')::numeric; cobrado := (r->>'efectivo_cobrado')::numeric; salidas := (r->>'salidas')::numeric;
  esperado := base + cobrado - salidas;
  dif := p_contado - esperado;
  if dif <> 0 and length(btrim(coalesce(p_nota, ''))) = 0 then
    raise exception '% $%: escribe una nota explicando por qué.',
      case when dif < 0 then 'Faltan' else 'Sobran' end,
      replace(to_char(abs(dif), 'FM999,999,999,990'), ',', '.') using errcode = '23514';
  end if;
  insert into public.cierres_caja (fecha, base, efectivo_cobrado, salidas, efectivo_esperado, efectivo_contado, diferencia,
                                   transferencias, transf_sin_verificar, abonos, nota, cerrado_por, queda_en_caja)
  values (p_fecha, base, cobrado, salidas, esperado, p_contado, dif,
          (r->>'transferencias')::numeric, (r->>'transf_sin_verificar')::int, (r->>'abonos')::int,
          nullif(btrim(p_nota), ''), auth.uid(), queda);
  return (select row_to_json(c) from public.cierres_caja c where fecha = p_fecha);
end $$;

revoke all on function public.resumen_caja(date) from public, anon;
grant execute on function public.resumen_caja(date) to authenticated;
revoke all on function public.cerrar_caja(date, numeric, text, numeric) from public, anon;
grant execute on function public.cerrar_caja(date, numeric, text, numeric) to authenticated;

commit;
