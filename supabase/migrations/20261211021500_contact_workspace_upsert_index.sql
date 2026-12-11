-- PostgREST upserts target the raw columns workspace_sender and email.
-- Keep the existing case-insensitive index and add the exact conflict target.
create unique index if not exists contacts_workspace_sender_email_upsert_idx
  on public.contacts (workspace_sender, email);

notify pgrst, 'reload schema';
