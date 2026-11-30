# Royal Archive — Multi-Wedding Photo & Video Gallery

A mobile-first, multi-wedding photo & video gallery web application built with **HTML5**, **Tailwind CSS (CDN)**, **Vanilla JavaScript (ES6 Modules)**, **Firebase v10 (Auth & Firestore)**, and **Google Drive API v3**.

## Project Files

- `index.html` — Responsive UI views, Lightbox modal, and Owner Console modal.
- `styles.css` — Royal Midnight & Gold Liquid Glass styling (`backdrop-filter: blur(20px)` strictly scoped to major containers; zero blur on gallery grid items for 60fps Android scrolling).
- `config.js` — Configuration for `firebaseConfig`, `GOOGLE_DRIVE_API_KEY`, and `OWNER_EMAILS`.
- `app.js` — In-App Browser guard, Google Sign-In, `?wedding=` routing, Firestore visitor tracking, 20-min Drive cache, 24-item batch pagination, bulk downloader, and Owner Console.
- `firestore.rules` — Production Firestore security rules restricting admin writes and visitor log reads strictly to `OWNER_EMAILS`.

## Setup Guide

1. **Firebase Project**
   - Create a project in the [Firebase Console](https://console.firebase.google.com/).
   - Enable **Authentication → Sign-in method → Google**.
   - Create a **Cloud Firestore** database.
   - Update `OWNER_EMAILS` inside both `config.js` and `firestore.rules`, then deploy `firestore.rules`:
     ```bash
     firebase deploy --only firestore:rules
     ```
2. **Google Drive API v3**
   - Enable the **Google Drive API** in Google Cloud Console.
   - Create an API Key (recommended: restrict by HTTP referrer to your hosting domain).
   - Paste the key into `GOOGLE_DRIVE_API_KEY` in `config.js`.
   - Ensure each wedding event Google Drive folder is shared as **"Anyone with the link → Viewer"**.
3. **Run Locally**
   - Because `app.js` uses ES6 modules, serve the folder over HTTP (for example, `npx serve .` or VS Code Live Server) rather than opening `index.html` via `file://`.
   - Add `localhost` (and your production domain) to **Firebase Auth → Settings → Authorized domains**.
