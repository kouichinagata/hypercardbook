// A {{MarkdownAIsecretConfirm}} value is tied to the Skill code and the hosts that existed when it was confirmed: they are
// part of what it is encrypted with. If either changes, the value cannot be used until the owner types it again, so a program
// that edits the Skill or the document cannot get at it. A {{MarkdownAIsecret}} value is not tied to them: its owner can read
// it anyway, and the Skill can be fixed without typing it again. Which of the two it is, is part of the encryption too.
import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import type { BookFrontmatter } from '$lib/book-frontmatter';
import type { SkillFile } from '$lib/skill-md';
import { isAllowedHost } from '$lib/secret-doc';
import { getSkillWithFiles } from './skills';

export type SecretGrant = { skill: string; hosts: string[]; files: SkillFile[]; grant: string; problem: string };

export async function secretGrant(supabase: SupabaseClient, userId: string, fm: BookFrontmatter): Promise<SecretGrant> {
    const none = (problem: string): SecretGrant => ({ skill: '', hosts: [], files: [], grant: '', problem });
    if (!fm.skill) return none('');
    const hosts = [...new Set(fm.hosts ?? [])].sort();
    const bad = hosts.find((h) => !isAllowedHost(h));
    if (bad) return none(`"${bad}" in hosts is not a host name.`);
    const skill = await getSkillWithFiles(supabase, userId, fm.skill);
    if (!skill || !skill.enabled) return none(`Your Skill "${fm.skill}" was not found or is turned off.`);
    const files = skill.fileContents;
    const grant = createHash('sha256').update(JSON.stringify([skill.name, files.map((f) => [f.path, f.content]), hosts])).digest('hex');
    return { skill: skill.name, hosts, files, grant, problem: '' };
}

export const secretContext = (bookId: string, name: string, confirm: boolean, grant: string) => `${bookId}:${name}:${confirm ? `confirm:${grant}` : 'open'}`;
