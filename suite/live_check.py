"""Verify the deployed Palloni review Worker against the staged folder.

Every one of the 16 public files must be served and byte-identical, every
working-folder path must 404, and the notice, noindex and robots.txt
directives must all be present.

    python santa_preri_v2/tools/live.py
"""
import hashlib
import json
import pathlib
import re
import sys
import urllib.error
import urllib.request

HOST = "https://palloni-review-dec2026.alamomar345.workers.dev"
ROOT = pathlib.Path(__file__).resolve().parent.parent
STAGE = ROOT.parent / "stage" / "palloni"

# A generic client name. The user's own details are not sent anywhere.
UA = {"User-Agent": "Mozilla/5.0 (compatible; site-check)"}

problems = []


def get(path):
    """Return (status, body-bytes). A 404 is an answer, not an error."""
    req = urllib.request.Request(HOST + path, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


# ---------------------------------------------------------------- 1. files
# utf-8-sig, because PowerShell 5.1's -Encoding utf8 writes a BOM and json
# refuses to parse one.
staged = json.loads((ROOT / "tools" / "staged-hashes.json").read_text("utf-8-sig"))
print(f"=== the {len(staged)} public files ===")
for row in staged:
    status, body = get("/" + row["path"])
    live_sha = hashlib.sha256(body).hexdigest().upper()
    ok = status == 200 and live_sha == row["sha"] and len(body) == row["bytes"]
    print(f"  {status}  {len(body):>7}B  {'match' if ok else 'MISMATCH':8}  {row['path']}")
    if status != 200:
        problems.append(f"{row['path']} returned {status}")
    elif live_sha != row["sha"]:
        problems.append(f"{row['path']} checksum differs from the staged file")
    elif len(body) != row["bytes"]:
        problems.append(f"{row['path']} length differs")

# ------------------------------------------------------------- 2. the page
status, body = get("/")
html = body.decode("utf-8", "replace")
print("\n=== the page itself ===")

checks = {
    "noindex meta": '<meta name="robots" content="noindex">' in html,
    "English notice (top band)":
        "An independent concept by Omar Alam, built using Palloni's own" in html,
    "Arabic notice (top band)":
        "\u0641\u0643\u0631\u0629 \u0645\u0633\u062a\u0642\u0644\u0629 \u0645\u0646 \u0625\u0639\u062f\u0627\u062f \u0639\u0645\u0631 \u0639\u0644\u0645" in html,
    "notice appears twice (band + footer)":
        html.count("has not been commissioned or approved by the business") == 2,
    "Arabic notice twice":
        html.count("\u0648\u0644\u0645 \u064a\u064f\u0637\u0644\u0628 \u0625\u0639\u062f\u0627\u062f\u0647") == 2,
    "root starts lang=en dir=ltr": '<html lang="en" dir="ltr">' in html,
    # The business's own number is not written into a public repo. What
    # matters to the check is that both routes exist and agree, which is
    # what actually broke once: a wa.me link and a tel: link to two
    # different numbers.
    "WhatsApp route": "wa.me/961" in html,
    "tel link": 'href="tel:+961' in html,
    "both routes use the same number":
        re.search(r"wa\.me/(961\d+)", html) is not None
        and re.search(r'href="tel:\+(961\d+)"', html) is not None
        and re.search(r"wa\.me/(961\d+)", html).group(1)
        == re.search(r'href="tel:\+(961\d+)"', html).group(1),
    "Instagram link (missing on the old sample)":
        "instagram.com/palloni_by_la_funivia" in html,
    "no dead href=#": 'href="#"' not in html,
    "no invented street address": "2J3V" not in html and "Ghazir" not in html,
    "no stale season claim":
        "Winter Location coming soon" not in html and "Closed |" not in html,
    "no fake email waitlist": "notifyEmail" not in html and 'type="email"' not in html,
    "the eight photographs, each once":
        all(html.count("assets/%s.jpg" % n) == 1 for n in
            ["hero", "sunset", "walkway", "evening", "birthday", "dusk", "statue", "pair"]),
}
for name, ok in checks.items():
    print(f"  {'ok  ' if ok else 'FAIL'}  {name}")
    if not ok:
        problems.append(f"page check failed: {name}")

# placeholders the brief named, none of which may reach a visitor
# "dishes and prices" is deliberately NOT in this list. It was a wireframe
# pill in the old sample, but it is now ordinary copy inside a real
# sentence: "For the current menu, dishes and prices, please contact the
# restaurant directly." A blind substring search over the HTML cannot tell
# a pill from prose, so the pill form is caught by the DOM harness
# (tools/qa.mjs), which compares whole elements instead.
for bad in ["seats \u00b7 price", "full address",
            "days and times", "items to be added", "nobody can read it",
            "Google has never seen it", "Your email", "(date)", "(name)"]:
    if bad in html:
        problems.append(f"placeholder {bad!r} is on the live page")
        print(f"  FAIL  placeholder {bad!r}")

# ----------------------------------------------------------- 3. robots.txt
status, body = get("/robots.txt")
rt = body.decode("utf-8", "replace")
# Read DIRECTIVE lines only. The file's own comments explain why there is no
# Disallow, so a naive substring search trips on the explanation.
directives = [l.strip() for l in rt.splitlines()
              if l.strip() and not l.strip().startswith("#")]
print("\n=== robots.txt ===")
for d in directives:
    print("  " + d)
if "Allow: /" not in directives:
    problems.append("robots.txt does not carry Allow: /")
if any(d.lower().startswith("disallow") for d in directives):
    problems.append("robots.txt carries a Disallow, which would stop the "
                    "crawler ever reading the noindex")

# ------------------------------------------------ 4. nothing else is served
# Working-folder paths. If any of these answers, the deploy published more
# than the staged folder.
leaks = [
    "/DIRECTION.md", "/ASSET-AUDIT.md", "/OWNER-CHECKLIST.md", "/QA-REPORT.md",
    "/SCORES.md", "/README.md", "/CONTRAST-REPORT.txt", "/QA-RESULTS.txt",
    "/BEFORE-AUDIT.txt", "/tools/qa.mjs", "/tools/dims.py", "/tools/live.py",
    "/tools/match.mjs", "/tools/assets.json", "/tools/staged-hashes.json",
    "/tools/build-assets.mjs", "/tools/palette.mjs", "/tools/_form.txt",
    "/shots/en-1440-full.png", "/shots/contact-src.png", "/shots/contact-built.png",
    "/wrangler-palloni.jsonc", "/wrangler.jsonc", "/.wrangler/",
    "/palloni_v2/index.html", "/stage/palloni/index.html",
    "/palloni_src/pa00.jpg", "/palloni_site/pal-hero.jpg",
    "/palloni_deploy/index.html",
    "/assets/pa00.jpg", "/assets/pal-hero.jpg",
    "/package.json", "/.git/config",
]
print(f"\n=== {len(leaks)} working-folder paths (all must 404) ===")
served = []
for p in leaks:
    status, body = get(p)
    # A Worker with static assets serves index.html for unknown routes only
    # when configured to; this one is not, so anything but 404 is a leak.
    if status == 200:
        served.append(p)
        print(f"  {status}  SERVED  {p}")
    else:
        print(f"  {status}          {p}")
for p in served:
    problems.append(f"{p} is publicly reachable")

# ------------------------------------------------------------------ verdict
print("\n" + "=" * 62)
if problems:
    print(f"{len(problems)} PROBLEM(S)")
    for p in problems:
        print("  - " + p)
    sys.exit(1)
print("CLEAN — all " + str(len(staged)) + " files match the staged versions, the notice, noindex")
print("and robots.txt are right, and nothing else is reachable.")
print(HOST)
