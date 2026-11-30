/**
 * Multi-Wedding Photo & Video Gallery — Configuration
 *
 * SETUP INSTRUCTIONS:
 * 1. Create a Firebase project at https://console.firebase.google.com/
 *    - Enable Authentication -> Sign-in method -> Google
 *    - Create a Cloud Firestore database
 *    - Deploy the accompanying `firestore.rules` file
 * 2. Paste your Firebase Web App config object below.
 * 3. Create a Google Cloud API Key with "Google Drive API" enabled
 *    (restrict it by HTTP referrer to your domain in production).
 * 4. Set OWNER_EMAILS to the Google email addresses of the admin/co-owners
 *    and update the same email list inside `firestore.rules`.
 */

export const firebaseConfig = {
  apiKey: "AIzaSyBRJGLy94raYNT_PLvOXqjFEkttfwJk4Qg",
  authDomain: "wedding-photos-15dad.firebaseapp.com",
  projectId: "wedding-photos-15dad",
  storageBucket: "wedding-photos-15dad.firebasestorage.app",
  messagingSenderId: "773840459912",
  appId: "1:773840459912:web:26ffcbd8afb8c2ff61673d"
};

// Google Cloud API Key with Google Drive API v3 enabled
export const GOOGLE_DRIVE_API_KEY = "AIzaSyBf3Us7LMDhnc83jc7RXoBobIonx8-upUM";

// Admin / Co-Owner Gmail addresses with Owner Console privileges
export const OWNER_EMAILS = [
  "devangjoshi2509@gmail.com",
  "friend_owner@gmail.com"
];

// Application tuning constants
export const APP_SETTINGS = {
  brandName: "Royal Archive",
  batchSize: 24,
  driveCacheTtlMs: 20 * 60 * 1000, // 20 minutes
  bulkDownloadDelayMs: 850
};
