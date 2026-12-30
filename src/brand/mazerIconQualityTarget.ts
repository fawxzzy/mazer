export const MAZER_ICON_QUALITY_TARGET_VERSION = 'mazer-icon-quality-target-v4' as const;
export const MAZER_ICON_CACHE_VERSION = 'mazer-site-icon-v3' as const;
export const MAZER_ICON_SOURCE_SHA256 = '291b26222de6287ad98e9d12fa6a364e9562dcffbbe6cf134a628d9bff462bf8' as const;

export const MAZER_ICON_QUALITY_TARGET = Object.freeze({
  version: MAZER_ICON_QUALITY_TARGET_VERSION,
  cacheVersion: MAZER_ICON_CACHE_VERSION,
  materialVersion: 'mazer-precision-arcade-material-v2',
  // Zac's fox-and-M icon (2026-12-30; replaced the 2026-12-29 logo), committed unretouched; the 1024 master is a pinned lanczos3 resize of it.
  sourceLogo: Object.freeze({
    repositoryPath: 'src/brand/source-art/mazer-logo-original-1254.png',
    width: 1254,
    height: 1254,
    bytes: 1_873_682,
    sha256: 'c7c1d89dc304bc38f6ef8766b51c480d8d8349cf529f83d17bf1493f86608d59'
  }),
  sourceMaster: Object.freeze({
    repositoryPath: 'src/brand/source-art/mazer-app-icon-master.png',
    width: 1024,
    height: 1024,
    bytes: 1_151_702,
    sha256: MAZER_ICON_SOURCE_SHA256
  }),
  generator: Object.freeze({
    repositoryPath: 'scripts/brand/generate-mazer-icons.mjs',
    command: 'npm run brand:icons',
    checkCommand: 'npm run brand:icons:check',
    implementation: 'sharp-lanczos3-logo-1254-master-1024-png-ico-v3'
  }),
  canonicalAsset: Object.freeze({
    repositoryPath: 'public/icons/mazer-app-icon.png',
    publicUrl: `/icons/mazer-app-icon.png?v=${MAZER_ICON_CACHE_VERSION}`,
    width: 1024,
    height: 1024,
    bytes: 1_151_702,
    sha256: MAZER_ICON_SOURCE_SHA256,
    derivation: 'byte-identical-copy'
  }),
  deliveryAssets: Object.freeze([
    Object.freeze({
      role: 'browser-default-favicon',
      repositoryPath: 'public/favicon.ico',
      publicUrl: `/favicon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '16x16 32x32 48x48',
      sha256: '48c6eb7145f6f7b741b32b7e85093950c6686291981e2574ec65d9113c1c0acf',
      derivation: 'glyph-cropped-rounded-lanczos3-png-ico'
    }),
    Object.freeze({
      role: 'windows-shortcut',
      repositoryPath: 'public/icons/mazer-app-icon.ico',
      publicUrl: `/icons/mazer-app-icon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '16x16 32x32 48x48',
      sha256: '48c6eb7145f6f7b741b32b7e85093950c6686291981e2574ec65d9113c1c0acf',
      derivation: 'glyph-cropped-rounded-lanczos3-png-ico'
    }),
    Object.freeze({
      role: 'apple-touch',
      repositoryPath: 'public/icons/apple-touch-icon.png',
      publicUrl: `/icons/apple-touch-icon.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '180x180',
      sha256: 'c718774e7da4942bbf3c6a09038b7fd3babe798f2b199b32c73e4fb72e4715c7',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-standard',
      repositoryPath: 'public/icons/icon-192.png',
      publicUrl: `/icons/icon-192.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '192x192',
      sha256: 'e59d7b6cc68fd3912859c65b336d41f05497e9c1b3567ae80c42ba376a8c4b5a',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-standard',
      repositoryPath: 'public/icons/icon-512.png',
      publicUrl: `/icons/icon-512.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '512x512',
      sha256: '79485ef02c6b5fc1c6d9a4d0e198b7836f85e57457d9c76e6d7727cec6f08c5c',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-maskable',
      repositoryPath: 'public/icons/icon-192-maskable.png',
      publicUrl: `/icons/icon-192-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '192x192',
      sha256: 'f3e0c0886ffd489754bce635360a7ec0047855b0eaaeec44862009e01e19fb52',
      derivation: 'lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding'
    }),
    Object.freeze({
      role: 'pwa-maskable',
      repositoryPath: 'public/icons/icon-512-maskable.png',
      publicUrl: `/icons/icon-512-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '512x512',
      sha256: '11914cab4b59abc20e02e31baae631cc239b0587b3f9b6e6c3808546933fdcf1',
      derivation: 'lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding'
    })
  ]),
  maskablePolicy: Object.freeze({
    background: '#000000',
    brightArtMinChannel: 80,
    guaranteedSafeCircleDiameterRatio: 0.8,
    completeVisibleArtFitsSafeCircle: true
  }),
  intentionalConsumers: Object.freeze([
    'browser-favicon',
    'pwa-install-metadata',
    'apple-touch',
    'windows-shortcut',
    'watch-pass-browser-metadata',
    'social-preview-app-image-composition',
    'boot-loader-inline-icon',
    'ios-launch-art',
    'workbox-precache'
  ]),
  supersededEvidence: Object.freeze([
    // The pre-logo site icon (FawxzzyWeb public/apps/mazer/icon.png, still live there); retired, see tests/brand.
    Object.freeze({
      path: 'src/brand/source-art/mazer-app-icon-master.png@pre-2026-12-29',
      sha256: '91764e546b8c1488b3d48baeda927ae18600b088178e190244fb9d8ce35e2440',
      authoritative: false
    }),
    Object.freeze({
      path: 'data/atlas/brand/mazer/mazer-app-icon-2026-07-09-source.png',
      sha256: '55677db4dff3896979d3e00e1b9ebcb85fd9fc04f106d5a67701cee61ea467d1',
      authoritative: false
    }),
    Object.freeze({
      path: 'data/atlas/ui-visual-proof/mazer/app-icon-2026-07-09/reference.png',
      sha256: '55677db4dff3896979d3e00e1b9ebcb85fd9fc04f106d5a67701cee61ea467d1',
      authoritative: false
    })
  ]),
  visualRules: Object.freeze([
    'site-app-image-is-the-only-master',
    'logo-is-the-source-unretouched',
    'high-quality-lanczos3-downsampling',
    'maskable-safe-zone-padding',
    'no-competing-authoritative-artwork'
  ])
} as const);

export const summarizeMazerIconQualityTarget = () => ({
  version: MAZER_ICON_QUALITY_TARGET.version,
  cacheVersion: MAZER_ICON_QUALITY_TARGET.cacheVersion,
  materialVersion: MAZER_ICON_QUALITY_TARGET.materialVersion,
  sourceLogo: { ...MAZER_ICON_QUALITY_TARGET.sourceLogo },
  sourceMaster: { ...MAZER_ICON_QUALITY_TARGET.sourceMaster },
  generator: { ...MAZER_ICON_QUALITY_TARGET.generator },
  canonicalAsset: { ...MAZER_ICON_QUALITY_TARGET.canonicalAsset },
  deliveryAssets: MAZER_ICON_QUALITY_TARGET.deliveryAssets.map((asset) => ({ ...asset })),
  maskablePolicy: { ...MAZER_ICON_QUALITY_TARGET.maskablePolicy },
  intentionalConsumers: [...MAZER_ICON_QUALITY_TARGET.intentionalConsumers],
  supersededEvidence: MAZER_ICON_QUALITY_TARGET.supersededEvidence.map((asset) => ({ ...asset })),
  visualRules: [...MAZER_ICON_QUALITY_TARGET.visualRules]
});
