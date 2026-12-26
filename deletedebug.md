# Remove developer tools before deployment

When asked to remove debug tools, remove the `devtools/` directory and this file.
In `server/dev-server.mjs`, remove the `devtools` and `devFiles` constants,
the `/__dev/` and `/devtools/` route handling, and the HTML bootstrap injection.
Restore `res.end(data)` for static responses.

In `app/game.js`, remove the entire block starting with
`// The development server injects this flag.` through the end of the file.
That block contains the development-only `window.__rami` bridge.

The production Docker image already excludes `devtools/` and does not inject
the bootstrap. Keep the game and website styles, game rules, and turn-control
tests. Run `npm test` and check that `/__dev/bootstrap.js` returns 404 from the
local server after removal.
