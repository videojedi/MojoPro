# MojoPro

> **Early release — this is a work in progress and needs extensive testing before production use.**

Electron desktop app for remotely controlling MojoPro cameras connected to a Haivision StreamHub via its REST API.

## Features

- Connect to StreamHub via HTTPS with API key authentication
- Browse all StreamHub inputs with connection status
- Switch between MojoPro cameras (e.g. Back Camera, Ultra Wide)
- Start/stop live streaming and recording
- Camera settings control:
  - White Balance (mode + manual temperature)
  - ISO (auto/manual)
  - Shutter Speed (auto/manual)
  - Focus (auto/manual)
  - Zoom
  - Audio Gain (with 0 dB reset button)
- Live preview thumbnail with audio level meters
- Settings persistence across sessions
- macOS signed universal build

## Getting Started

```sh
npm install
npm start
```

Enter your StreamHub host, port, and API key on the Setup tab, then connect.

## Building

```sh
npm run build:mac    # macOS universal DMG
npm run build:win    # Windows NSIS + portable
```

## Known Limitations

- Preview thumbnails and audio meters only appear when the field unit is actively streaming
- Camera settings POST is accepted by the API but some values may not persist depending on device state
- Live/record status toggles are optimistic — actual state is confirmed on next poll cycle
- Tested against StreamHub API v4.4.5 only

## License

MIT
