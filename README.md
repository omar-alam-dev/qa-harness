# qa-harness

A Playwright suite that loads a finished page at five widths in two
languages and fails the build on anything it finds, plus a contrast audit
that measures WCAG AA against the colours actually painted in the DOM.

These are the checks that run before any of my sites is deployed. They are
written as scripts, not as a library — each one knows about the site it
guards — but the checks themselves are the transferable part.

## What it checks

Every pass loads the page at one width in one language and asserts:

| check | how |
|---|---|
| horizontal overflow | `scrollWidth - innerWidth` on the document element |
| elements out of bounds | every rect against the viewport, both edges |
| image faults | drawn width against intrinsic width, per image |
| reused images | the same file in two places where each should be distinct |
| dead links | every `href` resolved |
| broken anchors | every `#fragment` has a target that exists |
| placeholders | wireframe strings that must never reach a visitor |
| console errors | including failed requests and `pageerror` |
| direction | `lang` and `dir` after the switch is actually clicked |
| contrast | every text node against the colour painted behind it |

Five widths: 375, 390, 768, 1024, 1440. Two languages. Ten passes.

On Palloni that is **1,634 contrast measurements and 80 image
measurements** in a single run.

## The contrast audit

The part worth reading is `getBackgroundColor`. An element's own
`background-color` is usually `rgba(0,0,0,0)`, so the colour a reader
actually sees is some ancestor's — and if an ancestor is partially
transparent, it is a composite of two. The audit walks up the tree,
composites partial alpha onto the first opaque colour beneath it, and
measures against that.

Thresholds follow WCAG 2.2: **4.5:1** for normal text, **3:1** for large
text, where large means `≥24px`, or `≥18.66px` at weight `≥700`. The audit
reads the computed font size and weight rather than guessing from the tag.

It only measures elements with text nodes of their own. Measuring a
container inherits a colour that is never painted at that size and
produces failures that are not real.

## Running it

```bash
npm install
node suite/qa-generic.mjs            # the portable pass
node suite/qa-palloni.mjs --shots    # a full site pass, writes screenshots
python suite/live_check.py           # post-deploy: checks the live host
```

Two notes from a Windows sandbox:

- Playwright's own browser download never completes here, so every script
  launches the installed Chrome with `executablePath`. Change that line if
  your Chrome is elsewhere.
- Everything is served over `http` on `127.0.0.1`, never `file://`. A
  `file://` page cannot read `file://` images onto a canvas, which breaks
  both the contrast audit and any image measurement.

## live_check.py

Runs after deploy, against the real host. It verifies that every staged
file matches what is being served by checksum, that the `noindex` meta and
the concept notice are present, and — the part that matters — that
**nothing else is reachable**: working folders, `.git`, `package.json`,
source directories and the wrangler config all have to return 404.

That check exists because `wrangler pages deploy` publishes the current
working directory. It once pushed an admin config containing a password
hash and a session secret to a public URL. Now nothing deploys from a
working folder, and this script proves it after the fact.

## A check being wrong is a result too

The placeholder detector originally searched the whole page text for a
list of strings. One of them was `dishes and prices`, which had been a
wireframe pill in an early draft. When the finished page gained the real
sentence "For the current menu, dishes and prices, please contact the
restaurant directly", the check failed on correct copy.

The page was right and the check was wrong. It now compares whole leaf
elements rather than searching the page, so a pill is caught and a
sentence is not. Loosening a check to make a build pass is how a suite
stops being worth running; fixing the check is not the same thing.

## Honest limits

- The suites are per-site. `qa-generic.mjs` is the closest to portable;
  the other two carry site-specific expectations.
- The contrast audit measures text against background. It does not do
  non-text contrast for every UI component, focus indicators, or anything
  requiring judgement.
- Nothing here tests keyboard order, screen-reader output or motion
  preferences. Those still need a person.
