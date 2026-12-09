# Paperseal

Paperseal is a local-first PDF viewer and fill-and-sign editor. It runs as an installable web app on Windows, macOS, iPhone and Android. Files, passwords and signatures stay in the browser. The app includes its PDF libraries, fonts and decoding resources and makes no requests to a third-party CDN.

## Using the editor

1. Choose **Open PDF**, drop a PDF into the workspace, or try the included two-page sample.
2. Select an existing form field to fill it. Use **Add text** or **Checkmark** for a scan or a flat form. Choose **Signature** to type your name or draw with a finger, pen or mouse. Tap the page to place it.
3. Select a placed mark to move, resize or remove it. Use the page controls to navigate, zoom or fit the document.
4. Choose **Export PDF** and keep the downloaded copy. Supported form fields remain editable in the export. Placed text, checkmarks and signatures become page content. The original file is preserved.

The document and edit history are held in memory. Export before closing or reloading. Local device storage holds the application and its bundled sample for offline use after the first online load. Browser storage eviction or clearing site data can require another online visit.

## Install

Open a hosted copy over HTTPS in a current browser. Each platform can also use it in a regular browser tab.

| Platform | Installation |
| --- | --- |
| Windows | In Edge or Chrome, use the install icon in the address bar or the browser’s app installation menu. |
| macOS | In Safari on supported macOS versions, choose **Add to Dock**. Chrome and Edge also support installation. |
| iPhone | Open in Safari, choose **Share → Add to Home Screen**, enable **Open as Web App** when offered, then tap **Add**. |
| Android | Open in Chrome and choose **Install app** or **Add to Home screen** from the browser menu. |

## PDF support

Standard AcroForm text fields, checkboxes, radio buttons, dropdowns and lists are supported. Marks use the page’s display coordinates so they follow its rotation, crop box and user-unit scale on export. Image-only scans can be viewed and marked. Text recognition (OCR), original PDF content editing and certificate-based signing are outside this release.

Drawn and typed signatures are visible electronic marks. Paperseal does not authenticate the signer or provide a signing audit trail. Encrypted PDFs can be viewed with the correct password. Encrypted, XFA and detected digitally signed documents are opened read-only. XFA form contents can require a dedicated XFA viewer.

## Build and run

Use Node.js 22.13 or later and npm.

```sh
npm ci
npm run build
npm start
```

Open the local address printed by the server. The development server binds to the loopback interface. To publish or use the app on another device, serve the contents of `dist/` on a static HTTPS host. The build uses relative URLs and supports installation at a repository subpath.

For a standalone desktop copy, run `node scripts/build-portable.mjs` after the build. Open the resulting `outputs/Paperseal.html` in a current desktop browser. The single file embeds the editor, sample PDF, PDF libraries, fonts and licences.

## Tests

```sh
npx playwright install chromium
npm run build
npm test
```

Tests cover field-value round trips, exported marks and signature positioning, page geometry, offline use, touch interaction and navigation. The workflow suite can also run with Playwright WebKit or Firefox using `TEST_BROWSER` after installing the corresponding browser.

## GitHub Pages

The included GitHub Actions workflow builds the application and runs the browser tests before deploying it. In the repository, select **Settings → Pages → Build and deployment → Source → GitHub Actions**, then push to `main` or run the workflow manually.

## Licence

Paperseal’s application code and sample form use the MIT licence. The PDF renderer is Mozilla PDF.js (Apache-2.0) and PDF export uses pdf-lib (MIT). The distribution retains the dependencies’ licence notices under `vendor/licenses/` and the corresponding PDF resource directories.
