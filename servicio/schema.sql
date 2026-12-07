-- CV Match — base de datos (Supabase → SQL Editor → pegar y ejecutar una vez)
-- Los perfiles se guardan CIFRADOS en el navegador con la contraseña del usuario:
-- esta base de datos nunca ve el CV, las respuestas ni las claves en texto legible.

-- Perfil cifrado de cada usuario
create table if not exists public.perfiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  registro jsonb not null,                        -- {v, salPass, iter, dekPass, salRec, dekRec, iv, datos}
  actualizado timestamptz not null default now(),
  constraint registro_tamano check (octet_length(registro::text) < 8000000)
);
alter table public.perfiles enable row level security;
drop policy if exists "perfil propio: leer" on public.perfiles;
drop policy if exists "perfil propio: crear" on public.perfiles;
drop policy if exists "perfil propio: cambiar" on public.perfiles;
drop policy if exists "perfil propio: borrar" on public.perfiles;
create policy "perfil propio: leer" on public.perfiles for select using (auth.uid() = user_id);
create policy "perfil propio: crear" on public.perfiles for insert with check (auth.uid() = user_id);
create policy "perfil propio: cambiar" on public.perfiles for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "perfil propio: borrar" on public.perfiles for delete using (auth.uid() = user_id);

-- Suscripciones (las escribe solo el servidor, con los avisos de Paddle)
create table if not exists public.suscripciones (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'gratis',
  estado text,
  paddle_subscription_id text,
  paddle_customer_id text,
  url_actualizar_pago text,
  url_cancelar text,
  periodo_fin timestamptz,
  actualizado timestamptz not null default now()
);
alter table public.suscripciones enable row level security;
drop policy if exists "suscripcion propia: leer" on public.suscripciones;
create policy "suscripcion propia: leer" on public.suscripciones for select using (auth.uid() = user_id);

-- Uso por mes (lo escribe solo el servidor)
create table if not exists public.uso (
  user_id uuid not null references auth.users(id) on delete cascade,
  mes text not null,                              -- 'AAAA-MM'
  contadores jsonb not null default '{}'::jsonb,  -- {ia, cv, analisis, busqueda}
  costo numeric not null default 0,               -- USD gastados por el servicio en este usuario
  primary key (user_id, mes)
);
alter table public.uso enable row level security;
drop policy if exists "uso propio: leer" on public.uso;
create policy "uso propio: leer" on public.uso for select using (auth.uid() = user_id);

-- Suma uso de forma atómica (la llama el servidor con la clave de servicio)
create or replace function public.sumar_uso(p_user uuid, p_mes text, p_campo text, p_costo numeric)
returns void language sql security definer set search_path = public as $$
  insert into public.uso (user_id, mes, contadores, costo)
  values (p_user, p_mes, jsonb_build_object(p_campo, 1), p_costo)
  on conflict (user_id, mes) do update set
    contadores = public.uso.contadores || jsonb_build_object(p_campo, coalesce((public.uso.contadores->>p_campo)::int, 0) + 1),
    costo = public.uso.costo + p_costo;
$$;
revoke all on function public.sumar_uso(uuid, text, text, numeric) from public, anon, authenticated;
grant execute on function public.sumar_uso(uuid, text, text, numeric) to service_role;
