-- ============================================================
-- Migración diciembre 2026 — Paso 2: roles (empleado, caja, admin)
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
--
-- NO cambia nada de lo que la aplicación hace hoy: solo crea la tabla de
-- roles y una función para consultarlos. Las reglas que usan estos roles
-- (quién cobra, quién edita el total) llegan en un paso posterior.
-- ============================================================

begin;

create table if not exists public.perfiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  rol        text not null check (rol in ('empleado', 'caja', 'admin')),
  nombre     text,
  created_at timestamptz not null default now()
);

-- Cada usuario solo puede ver su propio rol. Nadie puede cambiarlo desde la
-- aplicación: los roles se asignan únicamente aquí, en el SQL Editor.
alter table public.perfiles enable row level security;
drop policy if exists perfiles_ver_propio on public.perfiles;
create policy perfiles_ver_propio on public.perfiles
  for select using (auth.uid() = user_id);

-- Rol del usuario con sesión iniciada (null si no tiene rol asignado).
create or replace function public.mi_rol()
returns text
language sql stable security definer
set search_path = public
as $$
  select rol from public.perfiles where user_id = auth.uid()
$$;
revoke all on function public.mi_rol() from public, anon;
grant execute on function public.mi_rol() to authenticated;

commit;


-- ============================================================
-- Asignar los roles. Cambia los correos y corre cada línea.
-- (La cuenta de caja se crea antes en Authentication → Users → Add user.)
-- ============================================================

-- insert into public.perfiles (user_id, rol, nombre)
--   select id, 'admin', 'Administrador' from auth.users where email = 'CORREO-ADMIN'
--   on conflict (user_id) do update set rol = excluded.rol, nombre = excluded.nombre;

-- insert into public.perfiles (user_id, rol, nombre)
--   select id, 'empleado', 'Empleados' from auth.users where email = 'CORREO-EMPLEADOS'
--   on conflict (user_id) do update set rol = excluded.rol, nombre = excluded.nombre;

-- insert into public.perfiles (user_id, rol, nombre)
--   select id, 'caja', 'Caja' from auth.users where email = 'CORREO-CAJA'
--   on conflict (user_id) do update set rol = excluded.rol, nombre = excluded.nombre;


-- ============================================================
-- Revisión (solo lectura). Envía el resultado para planear el paso 3:
-- muestra qué cuenta es dueña de los clientes y pedidos que existen hoy.
-- ============================================================

-- select u.email, p.rol,
--        (select count(*) from public.clients  c where c.user_id = u.id) as clientes,
--        (select count(*) from public.orders   o where o.user_id = u.id) as pedidos,
--        (select count(*) from public.sessions s where s.user_id = u.id) as sesiones
-- from auth.users u
-- left join public.perfiles p on p.user_id = u.id
-- order by u.email;
