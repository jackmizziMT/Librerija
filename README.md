# Librerija ta' Jack

A home library app for iPhone. It runs from a web address, installs to the home screen and works offline.

## Install on iPhone

1. Open the app's address in Safari.
2. Tap Share, then Add to Home Screen.
3. Open it from the new icon. Use only that icon: Safari and the icon keep separate book lists.

## What it does

- Adds books by shelf photo, barcode, ISBN, title search, pasted list, CSV (Goodreads, StoryGraph, LibraryThing) or by hand.
- Shows them as spines on a shelf, covers or a list, grouped by shelf, genre or language.
- Tracks unread, reading, read, wishlist, ratings, loans, notes and a yearly goal.
- Suggests similar books.
- Backs up to a file and exports CSV.

## Where things live

Books are stored on the phone (IndexedDB). Nothing is sent to this repository. Book details come from Open Library, Google Books
and the national libraries of Germany (DNB), France (BnF) and Sweden (Libris).
Maltese books come from `data/malta.tsv`, built from the [National Book Council's ISBN database](https://www.isbndatabasemalta.org/)
with `tools/build-malta.py`; run it again now and then to pick up new titles.

Shelf photos are read by the owner's Claude app, by copy and paste, at no extra cost. A paid Claude API key is optional in Settings
and lets the app do that itself, search the web for rare ISBNs and write richer suggestions.
The key is stored unencrypted on the phone. Other sites published under the same `github.io` address share its storage, so publish only pages you trust there.

## Development

No build step. `npm start` serves the app on port 8080 and `npm test` runs the tests.
Raise the version at the top of `js/version.js` and in `sw.js` with every change, and say what changed. Otherwise installed phones keep the old files.

`vendor/anthropic.js` is `@anthropic-ai/sdk` 1.25.0 bundled with esbuild (MIT). `vendor/zxing.min.js` is `@zxing/library` 0.21.3 (Apache-2.0).
Fonts are Schibsted Grotesk, Archivo Narrow and Libre Bodoni (SIL Open Font License).
