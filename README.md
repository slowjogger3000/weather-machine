# Weather Machine

An endless ambient piece played by Bergen's weather, light and sky. Open the page and press Start:
https://slowjogger3000.github.io/weather-machine/

The music is made in the browser by the same engine that runs on a Mac in Bergen. Every few minutes
the Mac writes where the piece is to `state.json` on the `state` branch, and every listener's page
plays on from there, so everyone hears the same chords at the same time, about 4 minutes behind the
Mac. When the Mac is away, `.github/workflows/fallback.yml` adds MET Norway's forecast every 30
minutes, and the sun and moon are worked out in each browser.

Weather data: MET Norway (api.met.no), CC BY 4.0. Third-party code and its licences: `LICENSES.txt`.
Harmony and melody statistics in `config/style_grieg.json` are derived from the DCML Grieg Lyric Pieces corpus
(https://github.com/DCMLab/grieg_lyric_pieces), CC BY-NC-SA 4.0; that file is shared under the same licence.
This repository is published from the Weather Machine project by `web/deploy.sh`; changes made here
are overwritten.
