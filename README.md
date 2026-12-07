# Mistletunes 🎄

A cozy, Christmas-themed MP3 player for iPhone. It is a web app (PWA): open it in Safari, add it to the Home Screen, and it runs full-screen like a native app — offline.

## Features

- **Import songs** from the Files app, iCloud Drive or AirDrop (MP3, M4A, AAC, WAV).
- **Reads ID3 tags**: title, artist, album and embedded cover art. Files without tags use the file name (`Artist - Title.mp3`).
- **Songs stay on the iPhone** in the browser's database and play without internet.
- **Lock screen and Control Center controls** with artwork (Media Session API). Playback continues in the background.
- Shuffle, repeat all / repeat one, "Play next", Up next queue, Favorites, search and sorting.
- **Sleep timer** (15/30/45/60 minutes or end of song).
- Remembers the last song and position.
- Cozy touches: falling snow (tap ❄ to turn off), a fireplace glow, twinkling fairy lights while music plays, ornament artwork for songs without covers, and a "sleeps till Christmas" countdown.

## Put it on your iPhone

The app is plain HTML, CSS and JavaScript, so any static HTTPS host works (GitHub Pages, Netlify, Cloudflare Pages, Vercel).

1. Host the folder over **HTTPS** (needed for offline mode and Home Screen install).
2. Open the URL in **Safari** on the iPhone.
3. Tap **Share → Add to Home Screen**.
4. Open Mistletunes from the Home Screen and tap **+** to add songs.

## Run it locally

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. To test on an iPhone on the same Wi-Fi, use your computer's IP address. Offline mode needs HTTPS or localhost.

## Notes and limits

- iOS does not let web apps change the volume; use the iPhone's volume buttons.
- iOS can clear website data for sites you have not opened in weeks. Adding the app to the Home Screen makes that much less likely. Keep your original files.
- Apple Music / DRM-protected songs can't be imported; only files you own.

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Layout |
| `css/style.css` | Christmas theme |
| `js/app.js` | Player, library, queue, snow, sleep timer |
| `js/id3.js` | ID3v2.2/2.3/2.4 tag and cover-art reader |
| `js/db.js` | IndexedDB storage for songs |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icons/` | Home Screen install |
