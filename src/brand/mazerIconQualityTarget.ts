export const MAZER_ICON_QUALITY_TARGET_VERSION = 'mazer-icon-quality-target-v4' as const;
export const MAZER_ICON_CACHE_VERSION = 'mazer-site-icon-v2' as const;
export const MAZER_ICON_SOURCE_SHA256 = 'a63351ddd82d63c74203ecdc1bed97cabc1763e8f8a901dbd3c26fa82ee26e9b' as const;

export const MAZER_ICON_QUALITY_TARGET = Object.freeze({
  version: MAZER_ICON_QUALITY_TARGET_VERSION,
  cacheVersion: MAZER_ICON_CACHE_VERSION,
  materialVersion: 'mazer-precision-arcade-material-v2',
  // Zac's logo (2026-12-29), committed unretouched; the 1024 master is a pinned lanczos3 resize of it.
  sourceLogo: Object.freeze({
    repositoryPath: 'src/brand/source-art/mazer-logo-original-1254.png',
    width: 1254,
    height: 1254,
    bytes: 2_373_039,
    sha256: '1d2d0d2e5a2366856920cc2ea1098a30c65d2db87a1298a3bd2ff13f0a7ece79'
  }),
  sourceMaster: Object.freeze({
    repositoryPath: 'src/brand/source-art/mazer-app-icon-master.png',
    width: 1024,
    height: 1024,
    bytes: 1_464_030,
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
    bytes: 1_464_030,
    sha256: MAZER_ICON_SOURCE_SHA256,
    derivation: 'byte-identical-copy'
  }),
  deliveryAssets: Object.freeze([
    Object.freeze({
      role: 'browser-default-favicon',
      repositoryPath: 'public/favicon.ico',
      publicUrl: `/favicon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '16x16 32x32 48x48',
      sha256: '6c101aa5b6999dfb91a64b34bae391f03707090ec82b0f6dae5ff47883f3e539',
      derivation: 'glyph-cropped-rounded-lanczos3-png-ico'
    }),
    Object.freeze({
      role: 'windows-shortcut',
      repositoryPath: 'public/icons/mazer-app-icon.ico',
      publicUrl: `/icons/mazer-app-icon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '16x16 32x32 48x48',
      sha256: '6c101aa5b6999dfb91a64b34bae391f03707090ec82b0f6dae5ff47883f3e539',
      derivation: 'glyph-cropped-rounded-lanczos3-png-ico'
    }),
    Object.freeze({
      role: 'apple-touch',
      repositoryPath: 'public/icons/apple-touch-icon.png',
      publicUrl: `/icons/apple-touch-icon.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '180x180',
      sha256: '99f2b463d352c7584337952e1e1485919ae1d78404c3eefe3a914811a6fa25c9',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-standard',
      repositoryPath: 'public/icons/icon-192.png',
      publicUrl: `/icons/icon-192.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '192x192',
      sha256: '45de9e073578c147cef476f56b5f4024df78f8a94d7c006f0b62155b839a77b9',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-standard',
      repositoryPath: 'public/icons/icon-512.png',
      publicUrl: `/icons/icon-512.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '512x512',
      sha256: '0546514302f902adce45cf1736fbba2cdbe570b4def5eae8b560a5e7cdbcbdac',
      derivation: 'lanczos3-resize'
    }),
    Object.freeze({
      role: 'pwa-maskable',
      repositoryPath: 'public/icons/icon-192-maskable.png',
      publicUrl: `/icons/icon-192-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '192x192',
      sha256: 'eae38fe43b39e20cdac10d613b34d2eb7d8bd8496901f45967efbc8cfea3d4a3',
      derivation: 'lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding'
    }),
    Object.freeze({
      role: 'pwa-maskable',
      repositoryPath: 'public/icons/icon-512-maskable.png',
      publicUrl: `/icons/icon-512-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: '512x512',
      sha256: '37cc18531d5f52a9efb8d0dad36130f34d4a1843812e71803f8ad1bad58e5bef',
      derivation: 'lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding'
    })
  ]),
  maskablePolicy: Object.freeze({
    background: '#000001',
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
    // The pre-logo site icon (FawxzzyWeb public/apps/mazer/icon.png before 2026-12-29); retired, see tests/brand.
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
