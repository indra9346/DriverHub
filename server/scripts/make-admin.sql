-- Make one registered account a DriverHub administrator.
-- Change the email, then run everything in phpMyAdmin > SQL. Admins sign in at /dh-admin-access.
SET NAMES utf8mb4 COLLATE utf8mb4_bin;
SET @email = 'CHANGE-ME@example.com';

START TRANSACTION;
SET @id = NULL, @name = NULL;
SELECT id, JSON_UNQUOTE(JSON_EXTRACT(user_metadata, '$.full_name')) INTO @id, @name FROM users WHERE email = LOWER(TRIM(@email));
SET @name = COALESCE(NULLIF(NULLIF(@name, ''), 'null'), SUBSTRING_INDEX(LOWER(TRIM(@email)), '@', 1));
INSERT INTO profiles (id, role, full_name, email, status, created_at, updated_at)
  SELECT @id, 'admin', @name, LOWER(TRIM(@email)), 'active', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6) FROM (SELECT 1) AS one
  WHERE @id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = @id);
UPDATE profiles SET role = 'admin', status = 'active', email = LOWER(TRIM(@email)), full_name = COALESCE(NULLIF(full_name, ''), @name) WHERE id = @id;
DELETE FROM driver_profiles WHERE user_id = @id;
COMMIT;
SELECT IF(@id IS NULL, 'NOTHING CHANGED: no account with this email', 'This account is now an administrator') AS result;
