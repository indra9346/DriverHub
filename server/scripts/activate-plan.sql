-- Activate a hiring plan for one employer by email, for example after an offline
-- payment. Change the three values, then run everything in phpMyAdmin > SQL.
-- It does the same as a verified online payment. An unknown email or plan changes nothing.
SET NAMES utf8mb4 COLLATE utf8mb4_bin;
SET time_zone = '+00:00';
SET @email = 'CHANGE-ME@example.com';  -- the employer's sign-in email
SET @plan = 'jobs-3';                  -- jobs-3 | jobs-6 | jobs-13 | unlimited-quarterly
SET @reference = 'manual';             -- bank transfer or UPI reference

START TRANSACTION;
SET @now = UTC_TIMESTAMP(6), @order = UUID(), @employer = NULL, @name = NULL;
SELECT id INTO @employer FROM profiles WHERE email = LOWER(TRIM(@email)) AND role = 'employer' FOR UPDATE;
SELECT name, base + ROUND(base * 0.18), jobs, unlocks, slots, days INTO @name, @amount, @jobs, @unlocks, @slots, @days FROM (
  SELECT 'jobs-3' AS code, '3 Job credits' AS name, 1949 AS base, 3 AS jobs, 0 AS unlocks, 0 AS slots, 30 AS days
  UNION ALL SELECT 'jobs-6', '6 Job credits', 3649, 6, 0, 0, 90
  UNION ALL SELECT 'jobs-13', '13 Job credits', 7099, 13, 0, 0, 180
  UNION ALL SELECT 'unlimited-quarterly', 'DriverHub Unlimited', 5999, 0, 600, 1, 90
) AS plans WHERE code = @plan;
SET @ok = (@employer IS NOT NULL AND @name IS NOT NULL);
SET @until = NULL;
SELECT expires_at INTO @until FROM employer_subscriptions WHERE employer_id = @employer AND status = 'active' AND expires_at > @now FOR UPDATE;
SET @running = (@until IS NOT NULL), @expires = DATE_ADD(COALESCE(@until, @now), INTERVAL @days DAY);

INSERT INTO employer_subscriptions (id, employer_id, plan_name, job_credits, db_unlock_credits, active_job_slots, status, expires_at,
    gstin, billing_company_name, billing_address, created_at, updated_at, total_job_credits, total_db_unlock_credits, gstin_verified)
  SELECT UUID(), @employer, @name, 0, 0, 0, 'active', @expires, '', '', '', @now, @now, 0, 0, 0 FROM (SELECT 1) AS one
  WHERE @ok AND NOT EXISTS (SELECT 1 FROM employer_subscriptions WHERE employer_id = @employer);
UPDATE employer_subscriptions SET
    job_credits = IF(@running, job_credits, 0) + @jobs, db_unlock_credits = IF(@running, db_unlock_credits, 0) + @unlocks,
    total_job_credits = IF(@running, total_job_credits, 0) + @jobs, total_db_unlock_credits = IF(@running, total_db_unlock_credits, 0) + @unlocks,
    active_job_slots = GREATEST(IF(@running, active_job_slots, 0), @slots), plan_name = @name, status = 'active', expires_at = @expires, updated_at = @now
  WHERE @ok AND employer_id = @employer;
INSERT INTO driverhub_payment_orders (id, employer_id, provider_order_id, plan_code, plan_name, amount_paise, job_credits, database_credits,
    active_job_slots, validity_days, status, provider_payment_id, created_at, paid_at)
  SELECT @order, @employer, CONCAT('manual_', REPLACE(@order, '-', '')), @plan, @name, @amount * 100, @jobs, @unlocks, @slots, @days, 'paid',
    CONCAT('manual:', @reference, ':', LEFT(@order, 8)), @now, @now FROM (SELECT 1) AS one WHERE @ok;
INSERT INTO billing_transactions (id, employer_id, plan_details, amount, status, applies_until, invoice_id, job_credits_added, db_credits_added, created_at)
  SELECT @order, @employer, @name, @amount, 'Success', CONCAT(DATE_FORMAT(@expires, '%Y-%m-%dT%H:%i:%s.%f'), '+00:00'),
    CONCAT('DH-', UPPER(LEFT(REPLACE(@order, '-', ''), 12))), @jobs, @unlocks, @now FROM (SELECT 1) AS one WHERE @ok;
INSERT INTO notifications (id, user_id, title, message, type, `read`, link, created_at)
  SELECT UUID(), @employer, 'Hiring plan activated', CONCAT(@name, ' is active.'), 'system', 0, '/employer/billing', @now FROM (SELECT 1) AS one WHERE @ok;
-- Open pages of this employer and of administrators refresh by themselves.
UPDATE change_counter SET value = value + 1 WHERE @ok AND id = 1;
INSERT INTO change_log (id, table_name, audience, created_at)
  SELECT value, 'employer_subscriptions', @employer, @now FROM change_counter WHERE @ok AND id = 1;
COMMIT;
SELECT IF(@ok, CONCAT(@name, ' activated until ', @expires), 'NOTHING CHANGED: check the email and the plan code') AS result;
