/**
 * Prints a new Ed25519 signing key as a single-line env value for local .env files.
 * In AWS the key lives in Secrets Manager instead (week 8). Never commit a key.
 */
import { generateKeyPairSync } from 'node:crypto';

const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
console.log(`JWT_PRIVATE_KEY="${pem.trim().replace(/\n/g, '\\n')}"`);
