# Chrome Extension & Bridge Runtime Invariants (`local-workspace` v7.4.3)

1. **Zero White-Screen & Dead-Tab Auto-Healing (`v7.4.3`)**:
   - Never override `Document.prototype.visibilityState`/`hidden`/`hasFocus` or call `stopImmediatePropagation()` on `visibilitychange`.
   - Preserve `healBlankOrDeadGeminiTab` (`90s` cooldown in `background.js`), `settledHistoricalTurns` `WeakMap` (`O(1)` historical turn skip), and the `4`-context WebGL cap (`window.__mcpActiveWebGlEntries`) + `IntersectionObserver` off-screen pause.
   - Keep boot `/api/autopilot/nudge` calls on `sinceMediaId=9007199254740991&omitDataUri=1` (`8.2 KB` payload, zero `recentMedia` replay flood on service reactivation) and cap LRU caches (`<= 20` `dataUri`s / `<= 12` `Blob`s).
2. **Zero Video Flicker & Real-CSP `blob:` Streaming**:
   - `gemini.google.com` enforces `media-src 'self' blob:`. Keep `syncMediaElement` idempotent (`data-mcp-bound-src`, `0` spurious `video.load()` resets), pass `full=1` on video/audio fetches (`96 MiB` budget), and preserve `ensureBrowserPlayableMp4` (`mp4v -> avc1` H.264 `+faststart` auto-transcode).
3. **Auto-Pilot & Mobile Studio Gallery (`/studio-view`)**:
   - Never auto-type in `focusin`, gate `@` filter typing behind `isMentionMenuOpen()`, and preserve HMAC-signed `/studio-view` mobile gallery bundles + `s22mcp.apk` `FloatingMediaOverlayService` on Galaxy S22 Ultra.
