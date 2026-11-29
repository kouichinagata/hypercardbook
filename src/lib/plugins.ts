// 保存済みの設定（user_metadata.active_plugin_ids）がないユーザーの既定で有効なプラグイン / 組み込み Skill。
// bookmark-postit は既定では含めない（設定画面で明示的に有効にしたときだけ使う）。
export const DEFAULT_ACTIVE_PLUGIN_IDS = ['hypercard-hook', 'manga-book', 'manga-sprite', 'picture-book'];

// Pro 未満のユーザーも使える組み込み Skill（Skill メニューは使えないので、常に有効）。
export const ALL_PLAN_SKILL_IDS = ['card-app', 'hyperbook-db', 'hyperbook-db-app', 'verify-ui', 'contract-certificate', 'miniapp-builder', 'picture-book'];
