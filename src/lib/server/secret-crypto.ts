import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyFrom(encoded: string): Buffer {
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32) throw new Error('SECRET_DB_KEY must be 32 bytes in base64.');
    return key;
}

// `context` (book id and name) is authenticated, so a value cannot be moved to another document
export function encryptSecret(value: string, context: string, encodedKey: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyFrom(encodedKey), iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return ['v1', ...[iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'))].join('.');
}

export function decryptSecret(stored: string, context: string, encodedKey: string): string {
    const [version, iv, tag, data] = stored.split('.');
    if (version !== 'v1') throw new Error('Unknown secret format.');
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(encodedKey), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
