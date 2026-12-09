<p align="center"><img src="./screenshot.png" width="400px"></p>
<h1 align="center">Replace YouTube's Home with Subscriptions</h1>

Sets the [Subscriptions](https://www.youtube.com/feed/subscriptions) page as your default homepage on YouTube by redirecting all requests at the browser level

<p align="center"><a href="https://addons.mozilla.org/en-US/firefox/addon/ytmysubs/"><img src="https://blog.mozilla.org/addons/files/2020/04/get-the-addon-fx-apr-2020.svg" height="60" alt="Download YTMySubs from Firefox Add-ons"></a></p>

<p align="center"><img alt="Download YTMySubs from Firefox Add-ons" src="https://img.shields.io/amo/v/ytmysubs"></p>

## About

This small extension is meant to fix the missing setting that would allow avid users to go directly to the Subscriptions section of the YouTube website when clicking the logo. Great for anyone who wants to avoid the Home page by all means. Also redirects the "Home" menu item in the sidebar, or heck, any link that points to [https://www.youtube.com/](https://www.youtube.com/), no matter where it came from.

I used to maintain a userscript for this purpose, but due to YouTube's upcoming [Material redesign](https://www.reddit.com/r/google/comments/652obk/youtube_now_has_a_dark_mode_builtin/)'s use of [Polymer 2.0](https://www.polymer-project.org/) I simply couldn't work around their event handlers.

The extension sources live in `src/`. `npm run build` produces both store packages in `dist/`:

| Package | Browser | Manifest |
| --- | --- | --- |
| `dist/ytmysubs-<version>-chrome.zip` | Chrome Web Store | V3: service worker + `declarativeNetRequest` rules |
| `dist/ytmysubs-<version>-firefox.zip` | Firefox Add-ons | V2: blocking `webRequest` |

`npm test` builds the packages and validates both manifests, the redirect rules and the archives.

## Releasing

1. Bump `version` in `package.json` and `src/manifest.base.json` (the build refuses to run when they differ) and commit.
2. Tag that commit and push the tag: `git tag v1.1.2 && git push origin v1.1.2`.

The `Release` workflow then builds the packages from the tagged commit and publishes a GitHub release with both zips and `SHA256SUMS.txt`. Releases on this repository are immutable, so a published release is superseded by a new version rather than edited in place.

