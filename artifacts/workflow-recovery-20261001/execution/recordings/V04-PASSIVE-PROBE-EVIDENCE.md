# V04 corrupt resource: passive causal trace

Immutable receipt `v04-native-2026-10-02T21-10-44.717Z-0e5793d5-4be1-421d-88a4-b74c612a502f.json`, matching `-browser.json`. Native runner `90203f2347e33254ab21e766670d4161482187d92a6045dfca83b9a338865d47`, passive browser `3474fa6a1d4c3818c900105b800b3a38141d3123f8da1a3e4fa661cf22595d82`. All four original acceptance oracles remained unchanged; instrumentation observed DOM media events and Chrome network events only. No force reload, cache override, source patch, or response fulfillment was used in the probe.

The corrupt clip produced one actual206 response with `cache-control: private, no-store`, `fromDiskCache:false`, and `fromServiceWorker:false`. Its first video error was MediaError4 at476.9ms, readyState0/networkState3. The removed element retained the failed URL in currentSrc.

After the owned external object bytes were restored, explicit Refresh mounted a new video at747.1ms. Its loadstart at755.5ms was followed by MediaError4 at756.1ms and removal at757.7ms. CDP recorded only the initial clip request: retry failed without any new network request. This establishes a real remount and same-URL failed media-resource reuse; it does not establish a particular Chromium cache implementation or an HTTP cache cause.

Native source25/169 and all Web hashes stayed stable. Cold original recording rows retained the exact before/after hash `6276401c1be32f18ff10cb1cc26ede99880ff3672653f95e4681e2dd800c5dbf`. Owned runtime closed and ports3001/3100 were released.

Root approved the narrow next experiment: release the failed native video resource by removing src and calling load before the existing unavailable unmount. Source-before is `v04-recordings-page-before-resource-release.tsx`, SHA256 `0bf78905ba5a72d2f0a07a17cbbc9fb4b3baba0d8c4cd922c90314ce0b1203ef`. New source SHA256 `18a6a0058421b25d610bdd05ae0580fc436eccf4407d5ee2c80d6c2f85006fae`. Canonical src and the unchanged four-case oracle are preserved. A focused corrupt206/no-store reader retry case supplements the existing outage/no-export case. Shared build and actual after-fix execution are still required.

Jev's bounded advisory favored resource release before changing the URL (release0.97, retry token0.01, uncertain0.02). The judgment is advisory; runtime proof decides the result.
