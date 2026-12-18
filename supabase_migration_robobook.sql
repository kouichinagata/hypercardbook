-- RoboBook（HyperRobo キャラクター + HyperBook/Card）の保存名を hyperrobo から robobook に変える。
-- PapeRobo が HyperRobo に改名されたため、旧 HyperRobo は RoboBook になった。
-- アプリは play_mode: hyperrobo も RoboBook として読むので、このマイグレーションは実行しなくても動く。
-- 変えないもの: 既存の id（hyperrobo-…）。URL や launch_robo= のリンクを切らないため。
--
-- 実行前の確認（対象の件数）:
--   SELECT count(*) FROM public.books
--   WHERE markdown_content LIKE '---%'
--     AND split_part(markdown_content, E'\n---', 1) ~ '(^|\n)play_mode:[ \t]*hyperrobo[ \t]*\r?(\n|$)';
--   SELECT count(*) FROM public.books WHERE position('](hyperrobo:' in markdown_content) > 0;

BEGIN;

-- 書き換えで updated_at が今の時刻になると、各ユーザーの棚の並び順が変わる。
-- このトランザクションの間だけ updated_at のトリガーを止め、最後に戻す。
-- （version は books_bump_version で +1 される。RoboBook に翻訳キャッシュは無い）
ALTER TABLE public.books DISABLE TRIGGER trigger_books_updated_at;

-- 1. フロントマター（先頭の --- から次の --- まで）の play_mode: hyperrobo だけを書き換える。
--    本文に同じ文字列があっても触らない。
UPDATE public.books
SET markdown_content =
        regexp_replace(
            split_part(markdown_content, E'\n---', 1),
            '(^|\n)play_mode:[ \t]*hyperrobo[ \t]*(\r?)(\n|$)',
            '\1play_mode: robobook\2\3'
        )
        || substr(markdown_content, length(split_part(markdown_content, E'\n---', 1)) + 1)
WHERE markdown_content LIKE '---%'
  AND split_part(markdown_content, E'\n---', 1) ~ '(^|\n)play_mode:[ \t]*hyperrobo[ \t]*\r?(\n|$)';

-- 2. Stack の項目リンク [title](hyperrobo:<id>) を [title](robobook:<id>) にする。
UPDATE public.books
SET markdown_content = replace(markdown_content, '](hyperrobo:', '](robobook:')
WHERE position('](hyperrobo:' in markdown_content) > 0;

-- 3. books に play_mode 列がある環境では、その値もそろえる（列が無ければ何もしない）。
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'books' AND column_name = 'play_mode'
    ) THEN
        EXECUTE 'UPDATE public.books SET play_mode = ''robobook'' WHERE play_mode = ''hyperrobo''';
    END IF;
END;
$$;

ALTER TABLE public.books ENABLE TRIGGER trigger_books_updated_at;

COMMIT;
