-- Read-only. Run in the Supabase SQL Editor: returns ONE value holding every
-- DriverHub row, for server/scripts/build-import.js. It changes nothing.
-- The result contains personal data and password hashes: never put it in Git.
-- Only people who use DriverHub are included (a driver profile, a company, or an
-- administrator); accounts of other apps in the same project are left out.
with people as (
  select p.id from public.profiles p
  where p.role = 'admin' or exists (select 1 from public.driver_profiles d where d.user_id = p.id)
     or exists (select 1 from public.companies c where c.user_id = p.id)
)
select jsonb_build_object(
  'exported_at', now(),
  'left_out', (select count(*) from public.profiles where id not in (select id from people)),
  'users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'encrypted_password', u.encrypted_password,
      'user_metadata', coalesce(u.raw_user_meta_data, '{}'::jsonb), 'email_confirmed_at', u.email_confirmed_at, 'last_sign_in_at', u.last_sign_in_at,
      'banned_until', u.banned_until, 'created_at', u.created_at, 'updated_at', u.updated_at) order by u.created_at), '[]')
    from auth.users u where u.id in (select id from people)),
  'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'path', o.name, 'type', o.metadata->>'mimetype',
      'size', (o.metadata->>'size')::bigint, 'cache', o.metadata->>'cacheControl', 'owner', o.owner_id, 'created_at', o.created_at) order by o.bucket_id, o.name), '[]')
    from storage.objects o where o.bucket_id in ('driver-documents', 'resumes', 'company-logos', 'driverhub-blog-images')),
  'tables', jsonb_build_object(
    'profiles', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.profiles t where t.id in (select id from people)),
    'driver_profiles', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driver_profiles t),
    'driver_experiences', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driver_experiences t),
    'driver_documents', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driver_documents t),
    'companies', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.companies t),
    'employer_subscriptions', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.employer_subscriptions t),
    'billing_transactions', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.billing_transactions t),
    'saved_searches', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.saved_searches t),
    'candidate_unlocks', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.candidate_unlocks t),
    'jobs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.jobs t),
    'applications', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.applications t),
    'favorite_jobs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.favorite_jobs t),
    'direct_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.direct_messages t),
    'notifications', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.notifications t),
    'admin_actions', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.admin_actions t),
    'job_entitlement_events', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.job_entitlement_events t),
    'driverhub_payment_orders', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driverhub_payment_orders t),
    'driverhub_settings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driverhub_settings t),
    'driverhub_free_job_posts', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driverhub_free_job_posts t),
    'driverhub_blogs', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driverhub_blogs t),
    'driverhub_callback_requests', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.driverhub_callback_requests t)
  )
) as driverhub_export;
