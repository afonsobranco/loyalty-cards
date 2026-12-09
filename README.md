# Loyalty Cards

**Live:** https://afonsobranco.github.io/loyalty-cards/

Your store loyalty cards on your phone. Show the barcode full screen at the till instead of digging through your wallet. Everything stays on your device: no accounts, no servers.

- **Cards:** store, card number, barcode type, colour (suggested for common Portuguese stores, editable), an optional nickname or holder ("Mum's card"), notes and an optional front photo (shrunk on the device to 1200 px JPEG and kept in IndexedDB).
- **Barcode types:** EAN-13, EAN-8, UPC-A, Code 128, Code 39, ITF and QR. The type is picked from the number: a valid EAN-13, EAN-8, UPC-A or ITF-14 check digit is recognised, otherwise the store's usual type if the number fits it, then Code 128 (or QR for long or non-ASCII text). You can override it. Check digits are validated, with a warning when they don't match and a one-tap fix when the check digit is missing.
- **At the till:** tap a card for a white full-screen view with the barcode as large as the screen allows (a whole number of device pixels per bar, so it stays crisp), the number in large digits, a "turn brightness up" hint and a Screen Wake Lock so the display doesn't dim. Works in landscape. Big close button; the back gesture closes it too.
- **Scanning:** where the browser has `BarcodeDetector` (Chrome on Android), scan a card with the rear camera or read the barcode from a photo. Where it doesn't (iPhone), those buttons are hidden and you type the number.
- **Order:** most-used first (each opening counts), pinned cards on top in your own order (drag or arrows), or A–Z. Search by store, nickname, notes or digits.
- **Backup:** one JSON file with every card and photo (base64). Import shows a preview, then merges (newer edits win) or replaces. A gentle reminder appears when the last backup is 30+ days old.
- Undo for deletes, light and dark mode (follows the system, with a toggle; the till view stays white for scanners), installable PWA that works offline, deep links (`?card=<id>`, `?card=top`, `?add`) and manifest shortcuts.

The 1D encoders are written in [`barcode.js`](barcode.js). QR uses [qrcode-generator 1.4.4](https://cdnjs.com/libraries/qrcode-generator) from cdnjs, pinned with SRI and cached by the service worker for offline use. That is the only network request.

Store names and colours are suggestions to save typing. The app isn't linked to any store and uses no logos.

## Google Drive sync

Optional, off until you connect it from the sync chip in the header. It uses the shared [Tuna Sync](https://github.com/afonsobranco/afonsobranco.github.io/tree/main/sync) module from the hub, which keeps a copy in your own Google Drive (the hidden app folder) and nowhere else. Every photo is stored there as its own file, named by its SHA-256, so a photo is uploaded once and an edit uploads only the small JSON. If both devices changed, the app asks which version to keep. The app works the same without it, offline, or if the sync script can't load. The manual backup is unchanged.

Synced: cards (pins and pinned order included) and card photos. Not synced: how often each card was opened (each device keeps its own count, so showing a card at the till never needs Drive), theme, sort, the last-backup date.

## Storage

Same origin as the other tools, so everything is prefixed:

- `localStorage`: `loyalty-cards-cards`, `loyalty-cards-theme`, `loyalty-cards-ui`, `loyalty-cards-backup`
- IndexedDB: database `loyalty-cards`, store `photos`
- Cache Storage: `loyalty-cards-v1`; the service worker is scoped to `/loyalty-cards/`

## Tests

```bash
node test/unit.test.mjs
```

Unit tests cover check digits, the EAN/Code 128/Code 39/ITF tables and bar patterns against published reference values, Code 128 code-set selection and check values, validation and auto-detection, ordering, search, pins and backup merge/replace. Set `QR_LIB=/path/to/qrcode.min.js` to include the QR encoder.

[`test/roundtrip.html`](test/roundtrip.html) renders 25 samples across all seven types, rasterises the SVG and reads it back with `BarcodeDetector`. Open it in Chrome on Android or desktop macOS.
