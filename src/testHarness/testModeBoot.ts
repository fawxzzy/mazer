/**
 * First import of src/boot/main.ts. In a production build `import.meta.env.DEV` is the literal `false`, so this branch and
 * everything it imports (scenario registry, mock server, network guard) is removed from the bundle; CI proves it with
 * scripts/test-harness/assert-prod-bundle-clean.mjs after `npm run build`.
 */
import { bootTestMode } from './testModeMount';

if (import.meta.env.DEV && typeof window !== 'undefined') {
  bootTestMode(window as unknown as Parameters<typeof bootTestMode>[0], import.meta.env.DEV);
}
