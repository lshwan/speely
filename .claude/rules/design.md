# Design

The user's design rules (2026-12-05), in their words. They bind every UI
change and rank above any design skill, Impeccable included.

1. **Visuals over sentences**: the app over-explains with text, which is a UX
   anti-pattern; prefer visual cues (icons, state, layout, progressive
   disclosure) over explanatory paragraphs. Legal/privacy disclosures the code
   requires stay, but as short text with details behind a link or expander.
2. **Minimise scrolling**: only the main dashboard (with its generated
   components) may scroll. The login page and the other plain pages fit one
   screen without scrolling on phone and desktop. The "숫자 너머 우리의 일상을
   기록하는 곳" frame leaves the login page; on wide (web/tablet landscape)
   screens the left half becomes a splash-like brand panel matching the app's
   splash (brand: the new leaf icon, dark green and cream, from PR #127 /
   app/design/brand/), the login form on the right; on phones the login is a
   single screen.

Applying them:

- `PRODUCT.md` (product truth) and `DESIGN.md` (the visual system, with where
  today's screens still break these rules) at the repo root are the design
  references. Read them before UI work.
- Audits, critiques, redesigns and design-system changes run through
  `/impeccable`, bound by `.claude/skills/impeccable/reference/speely.md`. Its
  edits are product code under `code-generation-loop.md`.
- The user's decision (2026-12-07) on rule 1's disclosures: screens explain
  no Jev or internal mechanism (redaction, the Speely server, the external
  API); the privacy policy carries that. What stays on screen: the drafts
  line "이 기기에 7일간 암호화 보관해요" (shared `Disclosure` expander), the
  category agreement as consent in plain words (what is kept, anonymously,
  for how long), the Android capture panel's facts about the user's own data
  (raw text kept encrypted on the device for 7 days, up to 500 items;
  confirmed entries saved on the server and visible to the shared ledger's
  members), and the Android auto-read consent text, word for word, since it
  is consented under `AUTO_READ_DISCLOSURE`. A disclosure that stays
  keeps its full meaning: one short line, the rest one tap away. What it
  says, and consent versions such as `AUTO_READ_DISCLOSURE`, change only with
  the user's go.
- A page rebuilt to fit one screen gets a Playwright check that it does not
  scroll at phone (390x844) and desktop (1440x900) size.
