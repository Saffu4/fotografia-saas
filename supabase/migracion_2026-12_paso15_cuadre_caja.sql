-- ============================================================
-- Migración diciembre 2026 — Paso 15: Cuadre de caja diario
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- Requiere el paso 12 (medio de pago). No cambia datos existentes.
--
-- Cómo funciona (días en hora de Colombia):
--  * ajustes.base_caja: el sencillo fijo que queda en el cajón (lo pone el admin).
--  * caja_salidas: plata que sale del cajón (gasto, proveedor, retiro del dueño).
--  * payments.verificado_*: caja confirma que cada transferencia sí llegó.
--  * cerrar_caja(fecha, contado, nota): guarda la foto del día:
--      esperado = base + abonos en efectivo − salidas
--      diferencia = contado − esperado  (+ sobra, − falta)
--  * Día cerrado = bloqueado: no se agregan, cambian ni borran abonos ni
--    salidas de ese día. Solo el administrador lo reabre (reabrir_caja).
--  * Solo caja y el administrador ven y usan todo esto.
-- ============================================================

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'payments' and column_name = 'medio') then
    raise exception 'Primero corre migracion_2026-12_paso12_medio_pago.sql (paso 12).';
  end if;
end $$;

-- Día de un momento, en hora de Colombia.
create or replace function public.dia_bogota(t timestamptz)
returns date
language sql immutable
as $$ select (t at time zone 'America/Bogota')::date $$;

-- ---------- 1) Ajustes (base de caja) ----------
create table if not exists public.ajustes (
  clave      text primary key,
  valor      jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.ajustes (clave, valor) values ('base_caja', '0'::jsonb) on conflict (clave) do nothing;

alter table public.ajustes enable row level security;
drop policy if exists ajustes_ver   on public.ajustes;
drop policy if exists ajustes_admin on public.ajustes;
create policy ajustes_ver   on public.ajustes for select using (public.es_personal());
create policy ajustes_admin on public.ajustes for all using (public.mi_rol() = 'admin') with check (public.mi_rol() = 'admin');
revoke all on public.ajustes from anon;

-- ---------- 2) Salidas de efectivo ----------
create table if not exists public.caja_salidas (
  id             uuid primary key default gen_random_uuid(),
  fecha          timestamptz not null default now(),
  tipo           text not null check (tipo in ('gasto', 'proveedor', 'retiro')),
  monto          numeric(12,2) not null check (monto > 0),
  concepto       text not null check (length(btrim(concepto)) between 1 and 200),
  registrado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists caja_salidas_fecha_idx on public.caja_salidas (fecha);

alter table public.caja_salidas enable row level security;
drop policy if exists caja_salidas_ver    on public.caja_salidas;
drop policy if exists caja_salidas_crear  on public.caja_salidas;
drop policy if exists caja_salidas_borrar on public.caja_salidas;
create policy caja_salidas_ver    on public.caja_salidas for select using (public.puede_cobrar());
create policy caja_salidas_crear  on public.caja_salidas for insert with check (public.puede_cobrar());
create policy caja_salidas_borrar on public.caja_salidas for delete using (public.puede_cobrar());
revoke all on public.caja_salidas from anon;

-- ---------- 3) Transferencias verificadas ----------
alter table public.payments add column if not exists verificado_por uuid references auth.users(id) on delete set null;
alter table public.payments add column if not exists verificado_en  timestamptz;

-- ---------- 4) Cierres ----------
create table if not exists public.cierres_caja (
  fecha                date primary key,
  base                 numeric(12,2) not null,
  efectivo_cobrado     numeric(12,2) not null,
  salidas              numeric(12,2) not null,
  efectivo_esperado    numeric(12,2) not null,
  efectivo_contado     numeric(12,2) not null check (efectivo_contado >= 0),
  diferencia           numeric(12,2) not null,
  transferencias       numeric(12,2) not null,
  transf_sin_verificar integer not null default 0,
  abonos               integer not null default 0,
  nota                 text,
  cerrado_por          uuid references auth.users(id) on delete set null,
  cerrado_en           timestamptz not null default now()
);

alter table public.cierres_caja enable row level security;
drop policy if exists cierres_ver on public.cierres_caja;
create policy cierres_ver on public.cierres_caja for select using (public.puede_cobrar());
-- Se crean y borran solo con cerrar_caja / reabrir_caja.
revoke all on public.cierres_caja from anon, authenticated;
grant select on public.cierres_caja to authenticated;

create or replace function public.dia_cerrado(d date)
returns boolean
language sql stable security definer
set search_path = public
as $$ select exists (select 1 from public.cierres_caja where fecha = d) $$;

-- Resumen de un día (lo usa la pantalla y el cierre).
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
    'base', coalesce((select (valor #>> '{}')::numeric from public.ajustes where clave = 'base_caja'), 0),
    'efectivo_cobrado', coalesce(sum(p.amount) filter (where p.medio = 'efectivo'), 0),
    'transferencias', coalesce(sum(p.amount) filter (where p.medio = 'transferencia'), 0),
    'sin_medio', coalesce(sum(p.amount) filter (where p.medio is null), 0),
    'abonos_sin_medio', count(*) filter (where p.medio is null),
    'transf_sin_verificar', count(*) filter (where p.medio = 'transferencia' and p.verificado_en is null),
    'abonos', count(*),
    'salidas', coalesce((select sum(monto) from public.caja_salidas s where public.dia_bogota(s.fecha) = p_fecha), 0)
  ) into r
  from public.payments p
  where public.dia_bogota(p.payment_date) = p_fecha;
  return r;
end $$;

create or replace function public.cerrar_caja(p_fecha date, p_contado numeric, p_nota text default null)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  r json;
  base numeric; cobrado numeric; salidas numeric; esperado numeric; dif numeric;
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
  base := (r->>'base')::numeric; cobrado := (r->>'efectivo_cobrado')::numeric; salidas := (r->>'salidas')::numeric;
  esperado := base + cobrado - salidas;
  dif := p_contado - esperado;
  if dif <> 0 and length(btrim(coalesce(p_nota, ''))) = 0 then
    raise exception '% $%: escribe una nota explicando por qué.',
      case when dif < 0 then 'Faltan' else 'Sobran' end,
      replace(to_char(abs(dif), 'FM999,999,999,990'), ',', '.') using errcode = '23514';
  end if;
  insert into public.cierres_caja (fecha, base, efectivo_cobrado, salidas, efectivo_esperado, efectivo_contado, diferencia,
                                   transferencias, transf_sin_verificar, abonos, nota, cerrado_por)
  values (p_fecha, base, cobrado, salidas, esperado, p_contado, dif,
          (r->>'transferencias')::numeric, (r->>'transf_sin_verificar')::int, (r->>'abonos')::int,
          nullif(btrim(p_nota), ''), auth.uid());
  return (select row_to_json(c) from public.cierres_caja c where fecha = p_fecha);
end $$;

create or replace function public.reabrir_caja(p_fecha date)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador puede reabrir una caja cerrada.' using errcode = '42501';
  end if;
  delete from public.cierres_caja where fecha = p_fecha;
end $$;

revoke all on function public.resumen_caja(date) from public, anon;
revoke all on function public.cerrar_caja(date, numeric, text) from public, anon;
revoke all on function public.reabrir_caja(date) from public, anon;
grant execute on function public.resumen_caja(date) to authenticated;
grant execute on function public.cerrar_caja(date, numeric, text) to authenticated;
grant execute on function public.reabrir_caja(date) to authenticated;

-- ---------- 5) Día cerrado = bloqueado ----------
create or replace function public.caja_bloquear_dia_cerrado()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  d_old date; d_new date;
begin
  if tg_table_name = 'payments' then
    if tg_op <> 'INSERT' then d_old := public.dia_bogota(old.payment_date); end if;
    if tg_op <> 'DELETE' then d_new := public.dia_bogota(new.payment_date); end if;
    -- Marcar una transferencia como verificada no cambia el cuadre: se permite.
    if tg_op = 'UPDATE' and new.amount = old.amount and new.payment_date = old.payment_date
       and new.medio is not distinct from old.medio and new.order_id = old.order_id then
      return new;
    end if;
  else
    if tg_op <> 'INSERT' then d_old := public.dia_bogota(old.fecha); end if;
    if tg_op <> 'DELETE' then d_new := public.dia_bogota(new.fecha); end if;
  end if;
  if (d_old is not null and public.dia_cerrado(d_old)) or (d_new is not null and public.dia_cerrado(d_new)) then
    raise exception 'La caja del % ya se cerró: no se puede cambiar. El administrador puede reabrirla.',
      to_char(coalesce(d_new, d_old), 'DD/MM/YYYY') using errcode = '23514';
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.caja_bloquear_dia_cerrado() from public, anon, authenticated;

drop trigger if exists payments_dia_cerrado on public.payments;
create trigger payments_dia_cerrado
  before insert or update or delete on public.payments
  for each row execute function public.caja_bloquear_dia_cerrado();

drop trigger if exists caja_salidas_dia_cerrado on public.caja_salidas;
create trigger caja_salidas_dia_cerrado
  before insert or update or delete on public.caja_salidas
  for each row execute function public.caja_bloquear_dia_cerrado();

-- Quién verificó una transferencia lo pone la base.
create or replace function public.payments_verificar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.verificado_en is distinct from old.verificado_en then
    if new.verificado_en is not null then
      new.verificado_en := now();
      new.verificado_por := auth.uid();
    else
      new.verificado_por := null;
    end if;
  else
    new.verificado_en := old.verificado_en;
    new.verificado_por := old.verificado_por;
  end if;
  return new;
end $$;
revoke all on function public.payments_verificar() from public, anon, authenticated;
drop trigger if exists payments_verificado on public.payments;
create trigger payments_verificado
  before update on public.payments
  for each row execute function public.payments_verificar();

commit;

-- Verificación (opcional):
-- select public.resumen_caja(public.dia_bogota(now()));
