// sendspin-js's published dist uses extensionless relative imports (they
// resolve fine in bundlers, but not in Node's native ESM loader). This hook
// retries failed relative resolutions with a .js extension.
import { register } from 'node:module';

register('./loader.mjs', import.meta.url);
