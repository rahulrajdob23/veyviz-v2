# Veyviz Mobile exact Stitch assets

This folder is the static asset source for the mobile exact-screen preview.

Do not edit generated files in this directory by hand. Import the uploaded Stitch bundle with:

```bash
node tools/mobile/import-stitch-assets.mjs /path/to/stitch_screen_upload_manager.zip
```

The importer preserves the exported folder and file names and writes files directly under this directory.

Expected examples:

```text
a02_sign_in_redesigned/code.html
a04_mfa_challenge_redesigned/code.html
c01_dashboard_operator_center_v3/code.html
h01_settings_home_1e9fb22b.png/screen.png
```

The Expo app reads these files through the web app static path:

```text
/mobile-preview/stitch
```

The mobile code must never replace these exact screens with rebuilt React Native UI.
