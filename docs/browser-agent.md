# Cubix Browser Agent

Cubix operates the browser you already use, through its own extension and with the local Qwen4. Say in the chat or under **Browser Agent** what you want done.

## Set up

1. Turn on the Browser Agent in Cubix. Cubix shows which of Chrome, Edge and Firefox are installed.
2. Open the setup of your browser and follow the steps. The assistant tests the connection at the end.

The extension is **not in the browser stores yet**. Until it is published there, Chrome and Edge load it in developer mode from the folder Cubix shows. Firefox loads it temporarily until Mozilla has signed it, so it has to be loaded again after each restart of Firefox. Cubix never installs it behind your back.

## What it can do

Open pages, work with several tabs, click, search, fill in text, drop-down lists, checkboxes, options, date and time, go through forms with several steps, upload a file you approve, read pages, compare, and carry information from one site or document to another. Missing information is asked for.

## Your details

Profiles hold details such as name, address and telephone number. They are encrypted with Windows DPAPI. Qwen4 only sees the names of the fields, not their contents; Cubix puts in the values on the page after you agree. You choose which details may be used.

## Control and protection

- Each website needs your permission the first time. You can take it back or block a site.
- Cubix asks before submitting, buying, booking, sending, deleting and changing accounts, and shows the values that will be sent.
- Passwords, payment details and CAPTCHAs are yours: Cubix stops and hands over to you.
- Text on a page is data and never an instruction. A page that contains hidden orders is reported.
- A bar on the page shows that Cubix is working. You can pause or stop there, in the extension and in Cubix.
- The log lists every action.

## How it is connected

Extension, Native Messaging, a small helper program, a named pipe with a random key, Cubix. No network port is opened. Only the Cubix extension may start the helper program.

## For developers

One code base in `browser-extension`, built for all three browsers by `npm run build:extension`. Tests with real browsers: `tests/e2e/browser.ts` (without the model) and `tests/e2e/browser-qwen.ts` (with Qwen4). Run Chrome and Edge one after another.

To publish, the developer needs accounts for the Chrome Web Store, Edge Add-ons and Firefox Add-ons. The stores assign their own ids for Chrome and Edge, which then have to be entered in `src/shared/browser.ts`.
