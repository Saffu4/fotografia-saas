-- ============================================================
-- Migración diciembre 2026 — Paso 5: listas configurables desde la web
-- Requiere el paso 3 (migracion_2026-12_paso3_datos_compartidos.sql).
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No borra ningún dato.
--
-- Los tipos de trabajo/categorías (Fotoshow, Graduandos…) y los trabajadores
-- responsables (Maye, Gustavo…) pasan del código a la tabla "opciones".
-- El administrador los agrega, renombra, ordena, colorea u oculta desde
-- Configuración en la web. Todo el personal los ve; solo el admin los cambia.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.es_personal()') is null then
    raise exception 'Primero corre migracion_2026-12_paso3_datos_compartidos.sql (paso 3).';
  end if;
end $$;

create table if not exists public.opciones (
  id         uuid primary key default gen_random_uuid(),
  tipo       text not null check (tipo in ('categoria', 'responsable')),
  nombre     text not null check (length(btrim(nombre)) between 1 and 40),
  color      text,                                        -- clave de la paleta (orange, blue…)
  solo       text check (solo in ('pedidos', 'agenda')),  -- null = en ambos
  orden      int not null default 0,
  activo     boolean not null default true,               -- ocultar sin perder el color de registros viejos
  created_at timestamptz not null default now()
);
create unique index if not exists opciones_unico on public.opciones (tipo, lower(btrim(nombre)));

alter table public.opciones enable row level security;
drop policy if exists opciones_ver   on public.opciones;
drop policy if exists opciones_admin on public.opciones;
create policy opciones_ver   on public.opciones for select using (public.es_personal());
create policy opciones_admin on public.opciones for all
  using (public.mi_rol() = 'admin') with check (public.mi_rol() = 'admin');

-- Valores iniciales: los mismos que estaban en src/lib/constantes.js.
-- Solo se cargan si la lista está vacía (no pisan cambios hechos en la web).
insert into public.opciones (tipo, nombre, color, solo, orden)
select 'categoria', v.nombre, v.color, v.solo, v.orden
from (values
  ('Fotoshow',    'orange',  null,      1),
  ('Graduandos',  'blue',    null,      2),
  ('Yudith',      'pink',    null,      3),
  ('Gustavo',     'emerald', null,      4),
  ('Maye',        'violet',  null,      5),
  ('Eventos',     'yellow',  null,      6),
  ('Marquetería', 'rose',    'pedidos', 7),
  ('Sonido',      'cyan',    'agenda',  8)
) as v(nombre, color, solo, orden)
where not exists (select 1 from public.opciones where tipo = 'categoria');

insert into public.opciones (tipo, nombre, orden)
select 'responsable', v.nombre, v.orden
from (values ('Maye', 1), ('Gustavo', 2), ('Yudith', 3), ('Julieth', 4), ('Jhoanys', 5), ('Fotoshow', 6)) as v(nombre, orden)
where not exists (select 1 from public.opciones where tipo = 'responsable');

-- Renombrar una opción y, de paso, los pedidos y citas que la usan (para que
-- no queden registros con el nombre viejo, sin color ni filtro).
create or replace function public.renombrar_opcion(p_id uuid, p_nombre text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  o     public.opciones%rowtype;
  nuevo text := btrim(coalesce(p_nombre, ''));
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador puede renombrar opciones.' using errcode = 'insufficient_privilege';
  end if;
  if nuevo = '' or length(nuevo) > 40 then
    raise exception 'Escribe un nombre de 1 a 40 letras.';
  end if;
  select * into o from public.opciones where id = p_id;
  if not found then
    raise exception 'La opción ya no existe.';
  end if;
  if exists (select 1 from public.opciones where tipo = o.tipo and id <> p_id and lower(btrim(nombre)) = lower(nuevo)) then
    raise exception 'Ya existe "%" en esta lista.', nuevo;
  end if;

  update public.opciones set nombre = nuevo where id = p_id;
  if o.tipo = 'categoria' then
    update public.orders   set work_type = nuevo where lower(btrim(work_type)) = lower(btrim(o.nombre));
    update public.sessions set studio    = nuevo where lower(btrim(studio))    = lower(btrim(o.nombre));
  else
    update public.orders set responsible = nuevo where lower(btrim(responsible)) = lower(btrim(o.nombre));
  end if;
end $$;
revoke all on function public.renombrar_opcion(uuid, text) from public, anon;
grant execute on function public.renombrar_opcion(uuid, text) to authenticated;

commit;
