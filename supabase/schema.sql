-- BLACK INK optional Supabase foundation
-- Current app stores manuscript text locally in IndexedDB. This table is a
-- secure starting point for a future opt-in cloud backup feature; the current
-- version does NOT upload documents automatically.

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '이름 없는 이야기',
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists documents_user_updated_idx
  on public.documents (user_id, updated_at desc);

alter table public.documents enable row level security;

-- Users can only access their own rows.
drop policy if exists "Users can read their own documents" on public.documents;
create policy "Users can read their own documents"
  on public.documents for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own documents" on public.documents;
create policy "Users can insert their own documents"
  on public.documents for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own documents" on public.documents;
create policy "Users can update their own documents"
  on public.documents for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own documents" on public.documents;
create policy "Users can delete their own documents"
  on public.documents for delete
  using (auth.uid() = user_id);

comment on table public.documents is
  'Optional future cloud backup table. BLACK INK local-first version does not sync manuscript text here.';
