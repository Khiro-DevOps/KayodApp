-- HR Sub-Role Notification Scoping & Historical Cleanup
-- Removes misrouted non-recruitment HR notifications (resignation, offboarding,
-- incident reports IR-*, leave, overtime, undertime, payroll) from `recruiter`-only accounts.

DELETE FROM public.notifications n
WHERE n.recipient_id IN (
  SELECT p.id
  FROM public.profiles p
  WHERE p.hr_role = 'recruiter'
)
AND n.portal_scope = 'hr'
AND (
  n.type::text IN ('leave_status_changed', 'payroll_processed', 'schedule_published')
  OR n.action_url LIKE '/hr/offboarding%'
  OR n.action_url LIKE '/hr/incidents%'
  OR n.action_url LIKE '/hr/leaves%'
  OR n.action_url LIKE '/hr/attendance%'
  OR n.action_url LIKE '/hr/payroll%'
  OR n.title ILIKE '%resignation%'
  OR n.title ILIKE '%offboarding%'
  OR n.title ILIKE '%incident%'
  OR n.title ILIKE '%IR-%'
  OR n.title ILIKE '%leave%'
  OR n.title ILIKE '%overtime%'
  OR n.title ILIKE '%undertime%'
  OR n.title ILIKE '%payroll%'
  OR n.body ILIKE '%IR-%'
);
