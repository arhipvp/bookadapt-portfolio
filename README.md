# BookAdapt · Portfolio demo

BookAdapt is a local workspace for adapting Russian texts into German reading material. It splits source text
into editable passages and lets speakers use separate voices when rendering audio.

## Run locally

Install Node.js 22 or newer and run `npm ci` followed by `npm start`. Open the URL printed in your terminal.
For interactive adaptation, set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in a local `.env` using `.env.example`.
For audio, install Piper and compatible voice models and set the paths documented in `.env.example`.

Use the [original sample dialogue](examples/demo-dialog.txt) to create a project, preview chunks and adapt a
passage. New projects, audio and logs are stored locally under the ignored `data/` directory by default.
Real adaptation sends selected text to the configured provider, so use the sample for this demo.

## Checks

Run `npm test`. The server test reads the sample dialogue and verifies the path from project creation to the
adapted passage using a test provider. It does not require credentials or network access.
