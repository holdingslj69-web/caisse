-- Socle minimal imitant Supabase et Schedule, pour faire tourner les scripts de la caisse dans une base de TEST.
-- Ne jamais exécuter dans le projet Supabase de production.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
alter table auth.users add column if not exists raw_user_meta_data jsonb;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
-- extension http (pont fidélité) : simple imitation, jamais appelée par les tests
do $$ begin
  create type extensions.http_header as (field varchar, value varchar);
  create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
  create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar);
exception when duplicate_object then null; end $$;
create or replace function extensions.http_header(f varchar, v varchar) returns extensions.http_header language sql as $$ select row(f, v)::extensions.http_header $$;
create or replace function extensions.http(r extensions.http_request) returns extensions.http_response language sql as $$ select row(503, 'text/plain', null, 'test')::extensions.http_response $$;
create or replace function extensions.http_set_curlopt(a varchar, b varchar) returns boolean language sql as $$ select true $$;
-- pg_net (appels asynchrones) : imitation qui note les appels, pour les tests du scellement
create schema if not exists net;
create table if not exists net.appels (id bigserial primary key, url text, body jsonb, headers jsonb, le timestamptz default now());
create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb,
  timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.appels (url, body, headers) values (url, body, headers) returning id $$;
-- Schedule : équipe et rôles
create table if not exists public.employees (id uuid primary key default gen_random_uuid(), owner_id uuid references auth.users(id), user_id uuid,
  first_name text not null default 'Prénom', last_name text not null default 'Nom', access_level text default 'employee', active boolean default true,
  color text, role text not null default 'salle', pin_hash text, pin_tries int default 0, pin_bloque_jusqu timestamptz, created_at timestamptz default now());
create or replace function public.mon_etablissement() returns uuid language sql stable as $$ select nullif(current_setting('test.owner', true), '')::uuid $$;
create or replace function public.peut_gerer() returns boolean language sql stable as $$ select current_setting('test.owner', true) is not null $$;
create or replace function public.est_admin() returns boolean language sql stable as $$ select current_setting('test.owner', true) is not null and coalesce(current_setting('test.admin', true), '') <> 'non' $$;
create or replace function public.mon_employe_id() returns uuid language sql stable as $$ select null::uuid $$;
grant usage on schema public, auth, extensions to anon, authenticated;
-- Cette base est une base de TEST : déclaré AVANT les scripts (caisse_v15.sql ne marque production que si rien n'est déclaré)
create table if not exists public.caisse_environnement (id int primary key default 1 check (id = 1), nom text not null check (nom in ('production', 'test')), cree_le timestamptz not null default now());
insert into public.caisse_environnement (id, nom) values (1, 'test') on conflict do nothing;
