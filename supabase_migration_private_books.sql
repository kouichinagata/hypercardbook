-- Private documents are for their owner only. Before this, "Anyone can read books" let everyone read every row.
-- Applied to production on 2026-12-15. Run it AFTER supabase_migration_translations.sql, which opens book_translations to everyone.
--
--   Private               the owner
--   Anyone with the link  the owner; others by UUID only, read by the server with the service role key (src/lib/server/link-access.ts).
--                         Do not add link_access here: everyone could then list the link-shared documents.
--   Public                everyone
BEGIN;

ALTER POLICY "Anyone can read books" ON public.books
    USING (is_public IS TRUE OR auth.uid() = user_id);

-- A translation can be read by those who can read its document
ALTER POLICY "Allow public read access to book_translations" ON public.book_translations
    USING (EXISTS (
        SELECT 1 FROM public.books b
        WHERE b.id = book_id AND (b.is_public IS TRUE OR b.user_id = auth.uid())
    ));

COMMIT;
