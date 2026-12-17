# A Little World

A responsive birthday surprise website with one shared **Our Memories** scrapbook, a two-person photo handoff booth, letters, birthday cake, playlist, reasons, love jar, and mystery gift.

## Run locally

1. Install Node.js 20 or newer.
2. In this folder, run `npm install`.
3. Run `npm run dev` and open the local URL printed by Vite.

The eight bundled photos in **Our Memories** are static site assets and are visible to every visitor. Without Supabase credentials, any additional photos you upload are saved only in that browser's IndexedDB. Other personal edits and uploaded audio are also saved in the current browser only.

## Enable the shared Memory Book

1. Create a Supabase project.
2. In the Supabase SQL editor, run [`supabase/schema.sql`](supabase/schema.sql). It migrates existing photo categories into the single **Our Memories** collection.
3. In Supabase Authentication, create one owner user with an email and password. Keep public sign-up disabled; only this owner account can edit or delete shared entries.
4. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from the Supabase project API settings.
5. Restart Vite. Sign in through **Owner sign in** in the Memory Book.
6. Deploy the site over HTTPS and add the deployed origin to Supabase Auth's allowed site URLs/redirect URLs.

The anon/publishable key is intended for browser use and is not a service-role secret. Never put a Supabase service-role key in this frontend. Row-level security lets anyone view the shared gallery and lets only the signed-in owner create, edit, reorder, and delete records and upload photos. The bucket is publicly readable to support no-login viewing and downloadable share links, so only add photos you are comfortable making available to anyone who can access the deployed site. Original image files are uploaded without resizing; the browser can display them at smaller sizes.

### Two-person photobooth

The owner captures or chooses photo one and selects **Send your photo link**. The first photo is stored in the shared bucket and the copied link opens it in photo column one on another device without a viewer login. Choose from 20 face effects alongside the existing color filters. Animal effects use landmark-aligned face tints, markings, ears, and muzzles rather than emoji face stickers; the elephant trunk, for example, attaches at the detected nose. [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) tracks facial landmarks so effects follow head movement; tracking runs locally in the browser, and camera frames are not uploaded for detection. The task runtime and model are downloaded from their public hosts when an effect is first used. Effects are included in captured and chosen photos. The recipient can take or choose photo two at any later time, then compose and download the side-by-side strip as JPEG or PDF. The second photo and finished strip are composed in the recipient's browser; they are not uploaded automatically. Supabase setup is required for the asynchronous first-photo link. Without Supabase, both columns and local downloads still work on one device.

Owner editing is protected by Supabase Auth and row-level security. Photo link IDs are UUIDs, but gallery photos are public by design rather than confidential links.

## What persists where

- The eight bundled Memory Book photos: `public/memories/`, included in the deployed site and publicly visible.
- Additional shared Memory Book photos and metadata: Supabase Storage and Postgres, when configured.
- Additional photo previews without Supabase: IndexedDB in the current browser only.
- Letters, birthday note, reasons, jar notes, and gift message: browser local storage. Edit these in the source or deploy a shared content backend if both devices need live-shared personalization.
- Playlist audio: selected files stay in browser memory and need to be selected again after reload. A Spotify track, album, playlist, episode, or show URL can be embedded with Spotify's official player; the selected URL is saved in browser local storage and does not sync to another device unless you configure that link in the deployed site.
- Photobooth camera access: requires HTTPS in deployment (localhost is allowed during development). The **Send to her** action uploads to Supabase and copies a link to the clipboard. Without Supabase, use the download control.

## Build and deploy

- `npm run build` creates the static production site in `dist/`.
- Deploy `dist/` to a static host such as Netlify, Vercel, or Cloudflare Pages. Configure the two `VITE_SUPABASE_*` variables in the host's build environment and use HTTPS.
- Set the deployed URL in Supabase Auth URL configuration. Rebuild and redeploy after changing environment variables.

### Deploy through Vercel

1. Push this project to the empty GitHub repository.
2. Sign in to Vercel with an account that can access that GitHub repository, then choose **Add New Project** and import `samaksh-divs/MY-BABY-S-BIRTHDAY`.
3. Keep the detected Vite settings: build command `npm run build`, output directory `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as Vercel environment variables if cross-device photos and share links should work. Without them, the deployed Memory Book remains a device-local preview.
5. Click **Deploy**. Vercel provides a public `*.vercel.app` URL when the deployment succeeds. Add that URL to Supabase Auth's allowed site URLs if Supabase is configured.

## Notes

- The site does not include fabricated couple photos or personal relationship facts. Add actual images and personal text through the owner tools or editors.
- Eight original photos recovered from this browser's local scrapbook are bundled in `public/memories/`. They are public site assets; only include photos you are comfortable sharing with visitors.
- Cloud gallery access, uploads, owner controls, and share links require a configured Supabase project. They cannot be tested until project credentials and an owner user are supplied.
- Deleting a cloud memory requires a browser confirmation. Keep backups of original images elsewhere if they matter to you.