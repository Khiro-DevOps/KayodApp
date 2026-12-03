-- Ensure public.notifications is configured for Supabase Realtime and direct RLS
-- Note: KayodApp's notifications table uses `recipient_id` as the user foreign key.

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.notifications REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;

-- Direct column check RLS policies (no joins) so Realtime postgres_changes
-- reliably broadcasts every INSERT, UPDATE, and DELETE event to the recipient.
DROP POLICY IF EXISTS "notifs_select" ON public.notifications;
CREATE POLICY "notifs_select"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS "notifs_update" ON public.notifications;
CREATE POLICY "notifs_update"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (recipient_id = auth.uid())
  WITH CHECK (recipient_id = auth.uid());

DROP POLICY IF EXISTS "notifs_delete" ON public.notifications;
CREATE POLICY "notifs_delete"
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (recipient_id = auth.uid());
