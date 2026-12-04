// An image file made smaller before it is uploaded: at most 1200px on the longer side, as WebP.
// Used by the workspace's image upload and by MarkdownAIimg fields on the public card / book pages.
export function compressImage(file: File): Promise<Blob> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                reject(new Error('Canvas context not available'));
                return;
            }
            const maxDim = 1200;
            let width = img.width;
            let height = img.height;
            if (width > maxDim || height > maxDim) {
                if (width > height) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                } else {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                }
            }
            canvas.width = width;
            canvas.height = height;
            ctx.drawImage(img, 0, 0, width, height);
            canvas.toBlob((blob) => {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error('Canvas toBlob failed'));
                }
            }, 'image/webp', 0.82);
        };
        img.onerror = () => reject(new Error('Failed to load image for compression'));
    });
}

/**
 * A {{MarkdownAIimg}} field's image from the public card / book page: made smaller here, then sent to the page's sign endpoint,
 * which keeps it in the document owner's storage (the person filling it in may not be logged in). Returns the image URL.
 */
export async function postFieldImage(signUrl: string, file: File, headers: Record<string, string> = {}): Promise<string> {
    const blob = await compressImage(file);
    const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read the image.'));
        reader.readAsDataURL(blob);
    });
    const res = await fetch(signUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ image })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || typeof out.url !== 'string') throw new Error(out.error || 'Could not upload the image.');
    return out.url;
}
