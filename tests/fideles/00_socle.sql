-- Complète le socle de Schedule : ce que la caisse et Les Fidèles attendent de Supabase. Base de TEST uniquement.
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
alter table auth.users add column if not exists raw_app_meta_data jsonb default '{}'::jsonb;
create schema if not exists extensions;
do $$ begin
  create type extensions.http_header as (field varchar, value varchar);
  create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
  create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar);
exception when duplicate_object then null; end $$;
create or replace function extensions.http_header(f varchar, v varchar) returns extensions.http_header language sql as $$ select row(f, v)::extensions.http_header $$;
create or replace function extensions.http(r extensions.http_request) returns extensions.http_response language sql as $$ select row(503, 'text/plain', null, 'test')::extensions.http_response $$;
create or replace function extensions.http_set_curlopt(a varchar, b varchar) returns boolean language sql as $$ select true $$;
grant usage on schema extensions, auth to anon, authenticated, service_role;
create table if not exists public.caisse_environnement (id int primary key default 1 check (id = 1), nom text not null check (nom in ('production', 'test')), cree_le timestamptz not null default now());
insert into public.caisse_environnement (id, nom) values (1, 'test') on conflict do nothing;
alter extension pgcrypto set schema extensions;     -- comme dans Supabase
alter role service_role bypassrls;                      -- comme dans Supabase
