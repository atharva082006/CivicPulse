-- CivicPulse Supabase Schema (idempotent, non-destructive)
-- Run via: npm run db:setup (uses SUPABASE_DB_URL inside a transaction)

-- Profiles linked to Supabase Auth users.
-- Note: Do NOT add a trigger on auth.users; the server creates/upserts profiles explicitly.
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'citizen' check (role in ('citizen', 'officer', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists issues (
  id text primary key,
  title text not null,
  category text not null check (category in ('pothole', 'garbage', 'streetlight', 'water_leak', 'drainage', 'other')),
  status text not null default 'open' check (status in ('open', 'assigned', 'in_progress', 'resolved')),
  latitude double precision not null check (latitude >= -90 and latitude <= 90),
  longitude double precision not null check (longitude >= -180 and longitude <= 180),
  address_hint text not null,
  severity_score integer not null default 0 check (severity_score >= 0 and severity_score <= 100),
  severity_label text not null default 'low' check (severity_label in ('low', 'medium', 'high', 'critical')),
  report_count integer not null default 1 check (report_count >= 0),
  affected_count integer not null default 1 check (affected_count >= 0),
  department text not null,
  assigned_to text,
  escalation_level integer not null default 0 check (escalation_level >= 0 and escalation_level <= 3),
  age_days double precision not null default 0 check (age_days >= 0),
  cover_image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists reports (
  id text primary key,
  issue_id text not null references issues(id) on delete cascade,
  description text not null,
  category text not null check (category in ('pothole', 'garbage', 'streetlight', 'water_leak', 'drainage', 'other')),
  latitude double precision not null check (latitude >= -90 and latitude <= 90),
  longitude double precision not null check (longitude >= -180 and longitude <= 180),
  image_url text,
  image_urls text[] not null default '{}',
  image_paths text[] not null default '{}',
  reporter_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists timeline_events (
  id text primary key,
  issue_id text not null references issues(id) on delete cascade,
  status text not null check (status in ('open', 'assigned', 'in_progress', 'resolved')),
  note text not null,
  actor_name text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists affected_confirmations (
  issue_id text not null references issues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (issue_id, user_id)
);

-- Indexes required for filtering, bounding-box duplicate search, and detail lookups
create index if not exists idx_issues_status_category on issues(status, category);
create index if not exists idx_issues_lat_lng on issues(latitude, longitude);
create index if not exists idx_reports_issue_id on reports(issue_id);
create index if not exists idx_timeline_events_issue_created on timeline_events(issue_id, created_at);

-- Enable Row Level Security on every table with NO public policies.
-- Only the Express backend accesses these tables using the Supabase service role key,
-- which bypasses RLS. Direct anonymous/browser access is blocked by default.
alter table profiles enable row level security;
alter table issues enable row level security;
alter table reports enable row level security;
alter table timeline_events enable row level security;
alter table affected_confirmations enable row level security;

-- Ensure the backend's service_role can access these tables through PostgREST
grant all privileges on table
  profiles,
  issues,
  reports,
  timeline_events,
  affected_confirmations
to service_role;
