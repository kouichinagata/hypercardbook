-- Secret values of a `secret: true` Card / Book. Ciphertext only; RLS without policies: server key only.
CREATE TABLE IF NOT EXISTS public.document_secrets (
    book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (name ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$'),
    value text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (book_id, name)
);
ALTER TABLE public.document_secrets ENABLE ROW LEVEL SECURITY;

-- A secret document can never be public or link-shared, whichever path writes it
CREATE OR REPLACE FUNCTION public.keep_secret_books_private() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF left(NEW.markdown_content, 3) = '---'
       AND split_part(NEW.markdown_content, '---', 2) ~ '(^|\n)secret:[ \t]*true[ \t\r]*(\n|$)' THEN
        NEW.is_public := false;
        NEW.link_access := false;
        NEW.is_quark_choice := false;
        NEW.published_at := NULL;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS books_keep_secret_private ON public.books;
CREATE TRIGGER books_keep_secret_private BEFORE INSERT OR UPDATE ON public.books
    FOR EACH ROW EXECUTE FUNCTION public.keep_secret_books_private();
