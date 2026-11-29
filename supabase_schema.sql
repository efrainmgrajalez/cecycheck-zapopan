-- Ejecuta este script una sola vez en Supabase -> SQL Editor -> New Query -> Run

create table if not exists groups (
  id text primary key,
  name text not null,
  students jsonb not null default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists sessions (
  id text primary key,
  group_id text not null references groups(id) on delete cascade,
  group_name text not null,
  created_at_label text not null,
  keyword text not null,
  rotation_seconds integer not null default 0,
  status text not null default 'open',
  current_token text not null,
  prev_token text default '',
  prev_token_valid_until bigint default 0,
  token_expires_at bigint not null,
  lat double precision,
  lng double precision,
  radius_meters integer default 120,
  created_at timestamptz default now()
);

create table if not exists records (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  matricula text not null,
  name text not null,
  device_id text default '',
  distance_meters integer,
  checked_at text not null,
  created_at timestamptz default now()
);

-- Grupo demo inicial
insert into groups (id, name, students)
values (
  'grp-demo-1',
  '4°A - Informática (Demo)',
  '[
    {"matricula":"202601","name":"Ana García López"},
    {"matricula":"202602","name":"Carlos Méndez Ruiz"},
    {"matricula":"202603","name":"Fernanda Torres Díaz"},
    {"matricula":"202604","name":"Luis Hernández Soto"},
    {"matricula":"202605","name":"Sofía Ramírez Vega"}
  ]'::jsonb
)
on conflict (id) do nothing;
