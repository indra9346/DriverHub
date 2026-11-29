-- =====================================================================
-- DriverHub free job posts (2026-11-29). Run once in Supabase Dashboard ->
-- SQL Editor of the DriverHub project, after every other DriverHub SQL file
-- (README order). Safe to run more than once. Only DriverHub objects are
-- touched: nothing is dropped and no existing row is deleted.
--
-- Every employer can post a number of jobs for free (2 to start with).
-- Publishing a job (submit for review, publish live, publish a draft or
-- re-open a closed job) uses, in this order:
--   1. a paid job credit, 2. a free slot of a paid plan, 3. a free job post.
-- Administrators change the number for everyone (Admin -> Settings) or for
-- one employer (Admin -> Employers). When DriverHub rejects a job, the free
-- job post it used is given back, the same as a paid credit.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Platform setting: free job posts for each employer (default 2).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driverhub_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
ALTER TABLE public.driverhub_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driverhub_settings FROM anon, authenticated;
GRANT ALL ON public.driverhub_settings TO service_role;
INSERT INTO public.driverhub_settings (key, value) VALUES ('free_job_posts_per_employer', '2')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. Each employer's free job posts: an optional own number (NULL = the
-- platform number) and how many were used. Rows are created when needed.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driverhub_free_job_posts (
  employer_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  free_posts_limit integer CHECK (free_posts_limit IS NULL OR free_posts_limit BETWEEN 0 AND 1000),
  free_posts_used integer NOT NULL DEFAULT 0 CHECK (free_posts_used >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
ALTER TABLE public.driverhub_free_job_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driverhub_free_job_posts FROM anon, authenticated;
GRANT SELECT ON public.driverhub_free_job_posts TO authenticated;
GRANT ALL ON public.driverhub_free_job_posts TO service_role;
DROP POLICY IF EXISTS driverhub_free_posts_owner_admin_read ON public.driverhub_free_job_posts;
CREATE POLICY driverhub_free_posts_owner_admin_read ON public.driverhub_free_job_posts FOR SELECT TO authenticated
  USING (employer_id = auth.uid() OR public.is_driverhub_admin());
-- Only the database functions below change these rows (never the browser).
DROP TRIGGER IF EXISTS guard_driverhub_trusted_write ON public.driverhub_free_job_posts;
CREATE TRIGGER guard_driverhub_trusted_write BEFORE INSERT OR UPDATE OR DELETE ON public.driverhub_free_job_posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_driverhub_trusted_write();

-- Which entitlement a published job used (a free post is given back on rejection).
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS free_post_consumed boolean NOT NULL DEFAULT false;

-- Entitlement history also records free posts.
ALTER TABLE public.job_entitlement_events DROP CONSTRAINT IF EXISTS job_entitlement_events_entitlement_type_check;
ALTER TABLE public.job_entitlement_events ADD CONSTRAINT job_entitlement_events_entitlement_type_check
  CHECK (entitlement_type IN ('credit', 'slot', 'free'));

-- ---------------------------------------------------------------------
-- 3. Reading and changing the numbers.
-- ---------------------------------------------------------------------
-- The platform number (visitors may read it, e.g. "post 2 jobs free").
CREATE OR REPLACE FUNCTION public.driverhub_default_free_job_posts()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN s.value ~ '^[0-9]{1,4}$' THEN LEAST(s.value::integer, 1000) END
       FROM public.driverhub_settings s WHERE s.key = 'free_job_posts_per_employer'),
    2);
$$;
REVOKE ALL ON FUNCTION public.driverhub_default_free_job_posts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.driverhub_default_free_job_posts() TO anon, authenticated, service_role;

-- An employer sees their own row; an administrator sees every employer
-- (or one, with p_employer_id).
CREATE OR REPLACE FUNCTION public.get_driverhub_free_job_posts(p_employer_id uuid DEFAULT NULL)
RETURNS TABLE (
  employer_id uuid,
  default_limit integer,
  custom_limit integer,
  free_limit integer,
  used integer,
  remaining integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  platform_limit integer := public.driverhub_default_free_job_posts();
  caller_is_admin boolean := public.is_driverhub_admin();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to see free job posts';
  END IF;
  RETURN QUERY
  SELECT p.id,
         platform_limit,
         f.free_posts_limit,
         COALESCE(f.free_posts_limit, platform_limit),
         COALESCE(f.free_posts_used, 0),
         GREATEST(COALESCE(f.free_posts_limit, platform_limit) - COALESCE(f.free_posts_used, 0), 0)
    FROM public.profiles p
    LEFT JOIN public.driverhub_free_job_posts f ON f.employer_id = p.id
   WHERE p.role::text = 'employer'
     AND CASE WHEN caller_is_admin THEN (p_employer_id IS NULL OR p.id = p_employer_id)
              ELSE p.id = auth.uid() END
   ORDER BY p.created_at DESC NULLS LAST;
END;
$$;
REVOKE ALL ON FUNCTION public.get_driverhub_free_job_posts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driverhub_free_job_posts(uuid) TO authenticated, service_role;

-- Administrators: one employer's number (NULL = back to the platform number).
-- Returns how many free job posts that employer has left.
CREATE OR REPLACE FUNCTION public.set_driverhub_free_job_posts(p_employer_id uuid, p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  new_limit integer;
  new_used integer;
  left_count integer;
BEGIN
  IF NOT public.is_driverhub_admin() THEN
    RAISE EXCEPTION 'Administrator access is required';
  END IF;
  IF p_limit IS NOT NULL AND (p_limit < 0 OR p_limit > 1000) THEN
    RAISE EXCEPTION 'Free job posts must be a number from 0 to 1000';
  END IF;
  IF p_employer_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_employer_id AND role::text = 'employer'
  ) THEN
    RAISE EXCEPTION 'This employer account was not found';
  END IF;

  INSERT INTO public.driverhub_free_job_posts (employer_id, free_posts_limit, updated_at, updated_by)
  VALUES (p_employer_id, p_limit, now(), auth.uid())
  ON CONFLICT (employer_id) DO UPDATE
    SET free_posts_limit = EXCLUDED.free_posts_limit, updated_at = now(), updated_by = auth.uid()
  RETURNING free_posts_used INTO new_used;
  new_limit := COALESCE(p_limit, public.driverhub_default_free_job_posts());
  left_count := GREATEST(new_limit - new_used, 0);

  INSERT INTO public.admin_actions (admin_id, target_type, target_id, action, reason)
  VALUES (auth.uid(), 'employer', p_employer_id, 'set_free_job_posts',
          CASE WHEN p_limit IS NULL THEN 'Free job posts: platform number (' || new_limit || ')'
               ELSE 'Free job posts: ' || p_limit END);

  INSERT INTO public.notifications (user_id, title, message, type, link)
  VALUES (p_employer_id, 'Free job posts updated',
          'DriverHub set your free job posts to ' || new_limit || '. '
            || CASE WHEN left_count = 0 THEN 'None are left now.'
                    WHEN left_count = 1 THEN '1 is left to use.'
                    ELSE left_count || ' are left to use.' END,
          'system', '/employer/post-job');
  RETURN left_count;
END;
$$;
REVOKE ALL ON FUNCTION public.set_driverhub_free_job_posts(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_driverhub_free_job_posts(uuid, integer) TO authenticated, service_role;

-- Administrators: the platform number for every employer without their own number.
CREATE OR REPLACE FUNCTION public.set_driverhub_default_free_job_posts(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_driverhub_admin() THEN
    RAISE EXCEPTION 'Administrator access is required';
  END IF;
  IF p_limit IS NULL OR p_limit < 0 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'Free job posts must be a number from 0 to 1000';
  END IF;
  INSERT INTO public.driverhub_settings (key, value, updated_at, updated_by)
  VALUES ('free_job_posts_per_employer', p_limit::text, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  INSERT INTO public.admin_actions (admin_id, target_type, target_id, action, reason)
  VALUES (auth.uid(), 'settings', auth.uid(), 'set_default_free_job_posts', 'Free job posts per employer: ' || p_limit);
  RETURN p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.set_driverhub_default_free_job_posts(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_driverhub_default_free_job_posts(integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Publishing rule: paid credit, then plan slot, then a free job post.
-- (Same as supabase-live-repair-2026-10.sql plus the free job post step.)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_driverhub_job_entitlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
-- driverhub-free-posts-v1
DECLARE
  sub public.employer_subscriptions%ROWTYPE;
  has_plan boolean := false;
  slot_count integer := 0;
  company_ok boolean;
  free_row public.driverhub_free_job_posts%ROWTYPE;
  free_limit integer;
BEGIN
  IF public.is_driverhub_admin() THEN
    -- An approval starts the 30-day listing window from the approval time.
    IF TG_OP = 'UPDATE' AND OLD.status::text = 'pending' AND NEW.status::text = 'active' THEN
      NEW.expires_at := now() + interval '30 days';
      NEW.closed_at := NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.status::text = 'active' AND NEW.status::text <> 'active' THEN
      NEW.closed_at := now();
    END IF;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;  -- SQL editor / service role

  IF auth.uid() <> NEW.employer_id OR
     NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role::text = 'employer' AND status::text = 'active') THEN
    RAISE EXCEPTION 'Only the active employer who owns this listing may publish it';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.employer_id <> OLD.employer_id OR NEW.id <> OLD.id OR
       NEW.credit_consumed IS DISTINCT FROM OLD.credit_consumed OR
       NEW.slot_consumed IS DISTINCT FROM OLD.slot_consumed OR
       NEW.free_post_consumed IS DISTINCT FROM OLD.free_post_consumed OR
       NEW.expires_at IS DISTINCT FROM OLD.expires_at OR
       NEW.entitlement_consumed_at IS DISTINCT FROM OLD.entitlement_consumed_at THEN
      RAISE EXCEPTION 'Job owner, expiry and entitlement fields cannot be changed by the client';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status::text = 'draft' AND NEW.status::text IN ('pending', 'active', 'closed')) OR
      (OLD.status::text = 'pending' AND NEW.status::text = 'closed') OR
      (OLD.status::text = 'active' AND NEW.status::text = 'closed') OR
      (OLD.status::text = 'closed' AND NEW.status::text IN ('pending', 'active'))
    ) THEN
      IF OLD.status::text = 'pending' AND NEW.status::text = 'active' THEN
        RAISE EXCEPTION 'This job is waiting for DriverHub review and goes live after approval';
      END IF;
      RAISE EXCEPTION 'Employers cannot move a job from % to %', OLD.status, NEW.status;
    END IF;
    IF OLD.status::text = 'active' AND NEW.status::text = 'closed' THEN NEW.closed_at := now(); END IF;
    IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status::text NOT IN ('active', 'pending') THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.status::text = 'draft' THEN
      NEW.credit_consumed := false;
      NEW.slot_consumed := false;
      NEW.free_post_consumed := false;
      NEW.expires_at := NULL;
      NEW.entitlement_consumed_at := NULL;
      RETURN NEW;
    END IF;
    IF NEW.status::text NOT IN ('active', 'pending') THEN
      RAISE EXCEPTION 'A job must be saved as a draft or submitted with an entitlement';
    END IF;
  END IF;

  -- Publishing (insert, draft -> live, or re-opening a closed job) spends one entitlement.
  SELECT companies.verified AND companies.status::text = 'active' INTO company_ok
    FROM public.companies WHERE companies.user_id = NEW.employer_id;
  NEW.status := CASE WHEN COALESCE(company_ok, false) THEN 'active' ELSE 'pending' END;

  SELECT * INTO sub FROM public.employer_subscriptions
   WHERE employer_id = NEW.employer_id AND status::text = 'active' AND expires_at > now()
   FOR UPDATE;
  has_plan := FOUND;

  IF has_plan AND sub.job_credits > 0 THEN
    UPDATE public.employer_subscriptions SET job_credits = job_credits - 1, updated_at = now()
     WHERE employer_id = NEW.employer_id;
    NEW.credit_consumed := true;
    NEW.slot_consumed := false;
    NEW.free_post_consumed := false;
  ELSE
    IF has_plan THEN
      SELECT count(*) INTO slot_count FROM public.jobs
       WHERE employer_id = NEW.employer_id AND status IN ('active', 'pending') AND id <> NEW.id
         AND (expires_at IS NULL OR expires_at > now());
    END IF;
    IF has_plan AND sub.active_job_slots > slot_count THEN
      NEW.credit_consumed := false;
      NEW.slot_consumed := true;
      NEW.free_post_consumed := false;
    ELSE
      -- Free job posts: one row per employer, locked so two quick submits
      -- cannot both use the last free post.
      INSERT INTO public.driverhub_free_job_posts (employer_id) VALUES (NEW.employer_id)
        ON CONFLICT (employer_id) DO NOTHING;
      SELECT * INTO free_row FROM public.driverhub_free_job_posts
       WHERE employer_id = NEW.employer_id FOR UPDATE;
      free_limit := COALESCE(free_row.free_posts_limit, public.driverhub_default_free_job_posts());
      IF free_row.free_posts_used >= free_limit THEN
        IF has_plan THEN
          RAISE EXCEPTION 'No job credits, open hiring slots or free job posts are left. Recharge your plan to post more jobs.';
        END IF;
        RAISE EXCEPTION 'No free job posts are left on your account. Buy a hiring plan or contact DriverHub to post more jobs.';
      END IF;
      UPDATE public.driverhub_free_job_posts
         SET free_posts_used = free_posts_used + 1, updated_at = now()
       WHERE employer_id = NEW.employer_id;
      NEW.credit_consumed := false;
      NEW.slot_consumed := false;
      NEW.free_post_consumed := true;
    END IF;
  END IF;
  NEW.expires_at := now() + interval '30 days';
  NEW.closed_at := NULL;
  NEW.entitlement_consumed_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS enforce_driverhub_job_entitlement ON public.jobs;
CREATE TRIGGER enforce_driverhub_job_entitlement
  BEFORE INSERT OR UPDATE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_driverhub_job_entitlement();

-- An administrator's rejection gives back what the job used: a paid credit
-- or a free job post.
CREATE OR REPLACE FUNCTION public.refund_rejected_driverhub_job_credit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status::text = 'rejected' AND OLD.status::text IS DISTINCT FROM 'rejected'
     AND (public.is_driverhub_admin() OR auth.uid() IS NULL) THEN
    IF OLD.credit_consumed THEN
      UPDATE public.employer_subscriptions
         SET job_credits = job_credits + 1, updated_at = now()
       WHERE employer_id = OLD.employer_id;
      NEW.credit_consumed := false;
    END IF;
    IF OLD.free_post_consumed THEN
      UPDATE public.driverhub_free_job_posts
         SET free_posts_used = GREATEST(free_posts_used - 1, 0), updated_at = now()
       WHERE employer_id = OLD.employer_id;
      NEW.free_post_consumed := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS refund_rejected_driverhub_job_credit ON public.jobs;
CREATE TRIGGER refund_rejected_driverhub_job_credit
  BEFORE UPDATE OF status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.refund_rejected_driverhub_job_credit();

-- Entitlement history: 'credit', 'slot' or 'free'.
CREATE OR REPLACE FUNCTION public.record_driverhub_job_entitlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.entitlement_consumed_at IS NOT NULL AND
     (TG_OP = 'INSERT' OR NEW.entitlement_consumed_at IS DISTINCT FROM OLD.entitlement_consumed_at) THEN
    INSERT INTO public.job_entitlement_events (employer_id, job_id, entitlement_type)
    VALUES (NEW.employer_id, NEW.id,
            CASE WHEN NEW.credit_consumed THEN 'credit' WHEN NEW.free_post_consumed THEN 'free' ELSE 'slot' END);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS record_driverhub_job_entitlement ON public.jobs;
CREATE TRIGGER record_driverhub_job_entitlement
  AFTER INSERT OR UPDATE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.record_driverhub_job_entitlement();

-- The employer's notification says what came back after a rejection.
CREATE OR REPLACE FUNCTION public.notify_driverhub_job_moderation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND public.is_driverhub_admin() AND auth.uid() <> NEW.employer_id THEN
    INSERT INTO public.notifications(user_id, title, message, type, link)
    VALUES (NEW.employer_id,
      CASE NEW.status::text
        WHEN 'active' THEN 'Job approved'
        WHEN 'rejected' THEN 'Job not approved'
        WHEN 'closed' THEN 'Job closed by DriverHub'
        ELSE 'Job status updated' END,
      '"' || COALESCE(NEW.title, 'Your job') || '" ' ||
        CASE NEW.status::text
          WHEN 'active' THEN 'is approved and live. Drivers can apply now'
          WHEN 'rejected' THEN 'was not approved'
          WHEN 'closed' THEN 'was closed by DriverHub'
          ELSE 'is now ' || replace(NEW.status::text, '_', ' ') END ||
        CASE WHEN NEW.status::text = 'rejected' AND OLD.credit_consumed THEN '. Your job credit was returned.'
             WHEN NEW.status::text = 'rejected' AND OLD.free_post_consumed THEN '. Your free job post was returned.'
             ELSE '.' END,
      'system', '/employer/jobs');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notify_driverhub_job_moderation ON public.jobs;
CREATE TRIGGER notify_driverhub_job_moderation AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.notify_driverhub_job_moderation();

-- ---------------------------------------------------------------------
-- 5. Live updates: an employer's screen refreshes when an admin changes
-- their free job posts.
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'driverhub_free_job_posts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.driverhub_free_job_posts;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Result: one row to confirm the change.
SELECT public.driverhub_default_free_job_posts() AS free_job_posts_per_employer,
       (SELECT count(*) FROM public.profiles WHERE role::text = 'employer') AS employer_accounts,
       EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = 'enforce_driverhub_job_entitlement'
                 AND p.prosrc LIKE '%driverhub-free-posts-v1%') AS free_post_rule_installed,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'free_post_consumed') AS jobs_column_added;
