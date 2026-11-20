-- Prevent duplicate employee emails during verified SDR onboarding.
-- Existing user_registry employee emails were independently checked for
-- case-folded collisions before this additive index was proposed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_registry_employee_email_ci_unique
ON user_registry (lower(trim(employee_email)))
WHERE employee_email IS NOT NULL AND length(trim(employee_email))>0;