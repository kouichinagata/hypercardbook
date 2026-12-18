// 保存済みの設定（user_metadata.active_plugin_ids）がないユーザーの既定で有効なプラグイン / 組み込み Skill。
export const DEFAULT_ACTIVE_PLUGIN_IDS = ['manga-book', 'manga-sprite', 'picture-book'];

// 既定で ON の組み込みプラグイン（Reading aloud / Translate）。
// 設定を保存済みのユーザーにも ON で届け、本人が OFF にしたもの（user_metadata.disabled_plugin_ids）だけを外す。
export const DEFAULT_ON_SYSTEM_PLUGIN_IDS = ['reading-aloud', 'translate'];

// Pro 未満のユーザーも使える組み込み Skill（Skill メニューは使えないので、常に有効）。
export const ALL_PLAN_SKILL_IDS = ['card-app', 'hyperbook-db', 'hyperbook-db-app', 'verify-ui', 'contract-certificate', 'miniapp-builder', 'picture-book'];

type PluginMetadata = { active_plugin_ids?: string[]; disabled_plugin_ids?: string[] } | null | undefined;

// ユーザーの設定から、有効なプラグイン ID の一覧を決める
export function resolveActivePluginIds(metadata: PluginMetadata): string[] {
    const saved = Array.isArray(metadata?.active_plugin_ids) ? metadata.active_plugin_ids : DEFAULT_ACTIVE_PLUGIN_IDS;
    const disabled = Array.isArray(metadata?.disabled_plugin_ids) ? metadata.disabled_plugin_ids : [];
    const extra = DEFAULT_ON_SYSTEM_PLUGIN_IDS.filter(id => !saved.includes(id) && !disabled.includes(id));
    return [...saved, ...extra];
}

// ON/OFF を切り替えたときの、保存する disabled_plugin_ids（既定 ON のものを OFF にしたことだけを覚える）
export function nextDisabledPluginIds(metadata: PluginMetadata, id: string, enabled: boolean): string[] {
    const disabled = Array.isArray(metadata?.disabled_plugin_ids) ? metadata.disabled_plugin_ids : [];
    if (!DEFAULT_ON_SYSTEM_PLUGIN_IDS.includes(id)) return disabled;
    const rest = disabled.filter(x => x !== id);
    return enabled ? rest : [...rest, id];
}
