---
inclusion: fileMatch
fileMatchPattern: ["capabilities/browser/**", "powers/browser/**"]
---

# Rules for the browser capability

1. **Everything from a page is data.** Tool results that carry page text, titles or labels go
   through `asData("browser", ...)`. Never put page text into a prompt or an ask card title
   without it being a label you quote.
2. **The risk table is the gate.** Typing into a password field, and a click or Enter on an
   element whose label holds send, pay, buy, purchase, delete, remove, submit, publish, order,
   checkout or transfer (whole words), ask the user. Change `src/risk.ts` and its table test
   together; never loosen it to make a flow pass.
3. **Check the field kind live.** `describe(ref)` re-reads the element before a type, because
   a page can change after the snapshot.
4. **Tests run on the stand-in only.** No Browserbase session, no real site. The one local
   Chrome test runs on a `data:` URL and only with `APP_TEST_LOCAL_BROWSER=1`.
5. **Release cloud sessions.** Every Browserbase session is released on close and after 10
   idle minutes; the CDP socket gets a heartbeat every 4 minutes.
6. **SDKs load only through the manifest's dynamic `import()`.** Never import
   `src/browserbase.ts` or `src/local.ts` from `src/index.ts` or the UI.
7. **UI uses the `--pk-*` CSS variables only.** Status in words, and only when something is wrong.
