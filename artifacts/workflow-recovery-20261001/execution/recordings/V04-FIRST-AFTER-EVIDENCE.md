# V04 first after-fix execution: remaining corrupt-resource retry failure

Immutable receipt: `v04-native-2026-10-02T21-03-34.851Z-0e230514-383a-485c-b6e2-fc48e49d999d.json`, matching `-browser.json`. Runtime exited1, retained the isolated dataset, and closed its owned native/browser processes. Fixed ports3001/3100 were released to root.

Reviewed compiled Web BUILD_ID `umMT45tK4q-1YirBqZNQi`; RecordingDrawer source SHA256 `0bf78905ba5a72d2f0a07a17cbbc9fb4b3baba0d8c4cd922c90314ce0b1203ef`. After runner `ab47277c457995a7a16ea0b2ec28f1a682ba410183e6165eaf0dceba09a151f3`; browser remains the original four-case oracle `c8c6c89f9f2b0fab078db5725cce74f512da10200b49945a8335814040b62f29`.

| Actual case | Honest error | Actual recovery | Result |
| --- | --- | --- | --- |
| Pending index ID | Native exact metadata404, linked recording unavailable | Native ingest then exact200; decoded19frames,1.045s,1280×720 | Pass |
| Missing object | Actual media404, localized unavailable visible | Refresh sends a new206 media request; decoded19frames,1.045s | Pass |
| Corrupt object | Actual media206 corrupt bytes, localized unavailable visible | Refresh produces no second clip response in the passive response log; video visibility times out20s | Fail |
| Storage outage | Actual media500 from installed SDK503, localized unavailable visible | Refresh sends new206; decoded19frames,1.025s | Pass |

The original three native recording rows are unchanged in the independent cold read; before/after hash `4bdfc1131306e0eefaf263f93083f550eaf5098f5f8240ccc94ca915b5a1faff`. Exactly one supported pending ingest remains.25 direct/169 loaded source pairs and all recorded Web hashes stayed stable. No browser page errors.

Source trace shows the existing refresh changes a React video key and calls the current ref's load method. Video errors now unmount that element and show the honest unavailable alert. Gateway and BFF media handlers already emit `private, no-store`; no HTTP cache diagnosis is assumed. A new passive browser probe will observe mount/removal/error/currentSrc and CDP cache/request events before any further source patch. This result does not close V04.
