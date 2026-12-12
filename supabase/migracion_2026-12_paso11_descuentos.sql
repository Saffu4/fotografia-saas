-- ============================================================
-- Migración diciembre 2026 — Paso 11: Descuentos y tipos de cliente
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No cambia el total de ningún pedido existente.
--
-- Cómo funciona:
--  * tipos_cliente: Mayorista, Colegio / convenio, Cliente frecuente… cada
--    uno con un % de descuento sugerido (lo define el administrador).
--  * Cada cliente puede tener un tipo (lo asignan caja o el administrador).
--  * El pedido guarda: subtotal (valor normal), descuento, motivo y total
--    (lo que paga el cliente = subtotal − descuento). El total lo calcula
--    la base; nadie lo puede dejar distinto.
--  * Solo caja y el administrador aplican o cambian descuentos. Queda quién
--    y cuándo.
--  * Pedidos viejos: subtotal vacío y descuento 0 (siguen igual).
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.puede_cobrar()') is null then
    raise exception 'Primero corre migracion_2026-12_paso4_caja.sql (paso 4).';
  end if;
end $$;

-- ---------- 1) Tipos de cliente ----------
create table if not exists public.tipos_cliente (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null check (length(btrim(nombre)) between 1 and 40),
  descuento_pct numeric(5,2) not null default 0 check (descuento_pct between 0 and 100),
  activo        boolean not null default true,
  orden         integer not null default 0,
  created_at    timestamptz not null default now()
);
create unique index if not exists tipos_cliente_nombre_unico on public.tipos_cliente (lower(btrim(nombre)));

insert into public.tipos_cliente (nombre, orden)
select v.nombre, v.orden
from (values ('Mayorista / revendedor', 1), ('Colegio / convenio', 2), ('Cliente frecuente', 3)) as v(nombre, orden)
where not exists (select 1 from public.tipos_cliente);

alter table public.tipos_cliente enable row level security;
drop policy if exists tipos_cliente_ver    on public.tipos_cliente;
drop policy if exists tipos_cliente_admin  on public.tipos_cliente;
create policy tipos_cliente_ver   on public.tipos_cliente for select using (public.es_personal());
create policy tipos_cliente_admin on public.tipos_cliente for all
  using (public.mi_rol() = 'admin') with check (public.mi_rol() = 'admin');
revoke all on public.tipos_cliente from anon;

-- ---------- 2) Tipo de cada cliente ----------
alter table public.clients
  add column if not exists tipo_cliente_id uuid references public.tipos_cliente(id) on delete set null;
create index if not exists clients_tipo_idx on public.clients (tipo_cliente_id) where tipo_cliente_id is not null;

-- Solo caja y el administrador asignan o cambian el tipo de un cliente.
create or replace function public.clients_control_tipo()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.puede_cobrar() then return new; end if;
  if (tg_op = 'INSERT' and new.tipo_cliente_id is not null)
     or (tg_op = 'UPDATE' and new.tipo_cliente_id is distinct from old.tipo_cliente_id) then
    raise exception 'Solo caja o el administrador asignan el tipo de cliente (precios especiales).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke all on function public.clients_control_tipo() from public, anon, authenticated;
drop trigger if exists clients_tipo_control on public.clients;
create trigger clients_tipo_control
  before insert or update on public.clients
  for each row execute function public.clients_control_tipo();

-- ---------- 3) Descuento en el pedido ----------
alter table public.orders add column if not exists subtotal         numeric(12,2);
alter table public.orders add column if not exists descuento        numeric(12,2) not null default 0;
alter table public.orders add column if not exists descuento_motivo text;
alter table public.orders add column if not exists descuento_por    uuid references auth.users(id) on delete set null;
alter table public.orders add column if not exists descuento_en     timestamptz;

alter table public.orders drop constraint if exists orders_descuento_valido;
alter table public.orders add constraint orders_descuento_valido
  check (descuento >= 0 and (subtotal is null or descuento <= subtotal)) not valid;

-- Corre ANTES del cálculo del saldo (orders_b_saldo) y del control de
-- permisos (orders_c_control): el nombre "orders_a2" va primero.
create or replace function public.orders_calcular_descuento()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  cambio_desc boolean;
begin
  new.descuento := coalesce(new.descuento, 0);
  if new.descuento < 0 then
    raise exception 'El descuento no puede ser negativo.' using errcode = 'check_violation';
  end if;

  if tg_op = 'INSERT' then
    cambio_desc := new.descuento > 0;
    if new.subtotal is null then new.subtotal := coalesce(new.total, 0) + new.descuento; end if;
    new.total := new.subtotal - new.descuento;
  else
    cambio_desc := new.descuento is distinct from old.descuento
                or new.descuento_motivo is distinct from old.descuento_motivo;
    if new.subtotal is distinct from old.subtotal or new.descuento is distinct from old.descuento then
      -- Pedido viejo sin subtotal: su valor normal es el total que tenía.
      if new.subtotal is null then new.subtotal := coalesce(old.total, 0) + coalesce(old.descuento, 0); end if;
      new.total := new.subtotal - new.descuento;
    elsif new.total is distinct from old.total and new.subtotal is not null then
      -- Alguien cambió el total directamente: el valor normal lo sigue.
      new.subtotal := new.total + new.descuento;
    end if;
  end if;

  if new.subtotal is not null and new.descuento > new.subtotal then
    raise exception 'El descuento (%) no puede ser mayor que el valor del pedido (%).',
      '$' || replace(to_char(new.descuento, 'FM999,999,999,990'), ',', '.'),
      '$' || replace(to_char(new.subtotal, 'FM999,999,999,990'), ',', '.')
      using errcode = 'check_violation';
  end if;

  if cambio_desc then
    if auth.uid() is not null and not public.puede_cobrar() then
      raise exception 'Solo caja o el administrador pueden aplicar descuentos.' using errcode = 'insufficient_privilege';
    end if;
    if new.descuento > 0 and length(btrim(coalesce(new.descuento_motivo, ''))) = 0 then
      raise exception 'Escribe el motivo del descuento.' using errcode = 'check_violation';
    end if;
    if tg_op = 'UPDATE' and new.total < coalesce(new.advance, 0) then
      raise exception 'Con ese descuento el total quedaría por debajo de lo que el cliente ya abonó.' using errcode = 'check_violation';
    end if;
    if new.descuento = 0 then new.descuento_motivo := null; end if;
    new.descuento_por := auth.uid();
    new.descuento_en  := now();
  elsif tg_op = 'UPDATE' then
    new.descuento_por := old.descuento_por;
    new.descuento_en  := old.descuento_en;
  else
    new.descuento_por := null;
    new.descuento_en  := null;
  end if;

  return new;
end $$;
revoke all on function public.orders_calcular_descuento() from public, anon, authenticated;

drop trigger if exists orders_a2_descuento on public.orders;
create trigger orders_a2_descuento
  before insert or update on public.orders
  for each row execute function public.orders_calcular_descuento();

create index if not exists orders_descuento_idx on public.orders (descuento_en) where descuento > 0;

commit;

-- Verificación (opcional): pedidos con descuento.
-- select order_number, subtotal, descuento, total, descuento_motivo from public.orders where descuento > 0;
