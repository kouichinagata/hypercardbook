import { error, redirect } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { publishedHtmlRedirect } from '$lib/content-origin';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals, url }) => {
    const { userId, slug } = params;
    const supabase = locals.supabase;

    if (!userId || !slug) {
        throw error(400, 'Invalid request parameters.');
    }

    const storagePath = `${userId}/published/${slug}.html`;

    const bucket = supabase.storage.from('HyperCardBookBucket');

    // Its first publication decides its domain: www for the files from before html.hypercardbook.org, html for newer ones
    const { data: info, error: infoError } = await bucket.info(storagePath);
    if (infoError || !info) {
        console.error(`Failed to find published HTML in storage: ${storagePath}`, infoError);
        throw error(404, 'Published book not found.');
    }
    const target = publishedHtmlRedirect(url, info.createdAt, dev);
    if (target) throw redirect(302, target);

    // Download the standalone HTML file from Supabase Storage
    const { data, error: downloadError } = await bucket.download(storagePath);

    if (downloadError || !data) {
        console.error(`Failed to download published HTML from storage: ${storagePath}`, downloadError);
        throw error(404, 'Published book not found.');
    }

    try {
        const htmlText = await data.text();
        return new Response(htmlText, {
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-cache'
            }
        });
    } catch (err: any) {
        console.error('Failed to parse storage file content:', err);
        throw error(500, 'Failed to read book content.');
    }
};
