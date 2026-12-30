#!/usr/bin/env python3
"""Builds docs/demo/demo.svg, an animated terminal recording of a real run.

The lines below are copied from a real session against examples/next-authjs
(`next dev`, JWT sessions). Long tokens are shortened with an ellipsis, the page text is joined onto
two lines with "·", and the
lines starting with "#" are captions, not program output. To refresh it, run the
example, repeat the commands, paste the new output here and run this script.
"""
from html import escape
from pathlib import Path

# (kind, text): cmd = command typed, out = program output, note = caption, gap = blank line
LINES = [
    ("note", "# Without devdoor: the agent opens a signed-in page"),
    ("cmd", "curl -sI localhost:3000/account"),
    ("out", "HTTP/1.1 307 Temporary Redirect"),
    ("out", "location: /"),
    ("note", "# Sent to the sign-in page. The agent won't type a password, so it stops."),
    ("gap", ""),
    ("note", "# With devdoor"),
    ("cmd", "npx devdoor url --as member --to /account"),
    ("out", "http://localhost:3000/devdoor/enter?t=v2.eyJhdWQiOiJkZXZkb29yOmVudGVy…"),
    ("cmd", 'curl -si "$LINK"'),
    ("out", "HTTP/1.1 303 See Other"),
    ("out", "location: http://localhost:3000/account"),
    ("out", "set-cookie: authjs.session-token=eyJhbGciOiJkaXIiLCJlbmMiOi…"),
    ("cmd", 'curl -s -H "cookie: $COOKIE" localhost:3000/account'),
    ("out", "Your account · Signed in as member@devdoor.test"),
    ("out", "Notebook: $12 · Shipping: $5 · Total: $125"),
    ("note", "# Signed in with a real Auth.js session, and the agent can now see the bug."),
    ("cmd", 'curl -sI "$LINK"'),
    ("out", "HTTP/1.1 404 Not Found"),
    ("note", "# Each link works once and expires after 60 seconds."),
]

W, LINE_H, TOP, LEFT = 860, 21, 52, 22
H = TOP + LINE_H * len(LINES) + 24
STEP = {"cmd": 1.1, "out": 0.35, "note": 0.9, "gap": 0.4}
HOLD = 5.0

times, t = [], 0.6
for kind, _ in LINES:
    times.append(t)
    t += STEP[kind]
total = t + HOLD

colors = {"cmd": "#e6edf3", "out": "#9da7b3", "note": "#7ee787"}
css, body = [], []
for i, ((kind, text), start) in enumerate(zip(LINES, times)):
    if kind == "gap":
        continue
    p = start / total * 100
    css.append(f"@keyframes l{i}{{0%,{p:.2f}%{{opacity:0}}{p + 0.01:.2f}%,100%{{opacity:1}}}}.l{i}{{animation:l{i} {total:.1f}s steps(1,end) infinite}}")
    y = TOP + i * LINE_H
    shown = ("$ " + text) if kind == "cmd" else text
    body.append(f'<text class="l{i}" x="{LEFT}" y="{y}" fill="{colors[kind]}">{escape(shown)}</text>')

svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-label="Terminal recording: without devdoor the page redirects to sign-in; with devdoor a one-time link signs the agent in, the page shows Total: $125, and the link fails a second time.">
<style>text{{font:13.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre;opacity:0}}{"".join(css)}</style>
<rect width="{W}" height="{H}" rx="10" fill="#0d1117"/>
<circle cx="22" cy="20" r="6" fill="#ff5f56"/><circle cx="42" cy="20" r="6" fill="#ffbd2e"/><circle cx="62" cy="20" r="6" fill="#27c93f"/>
<text x="{W // 2}" y="24" fill="#6e7681" text-anchor="middle" style="opacity:1">devdoor · examples/next-authjs · next dev</text>
{chr(10).join(body)}
</svg>
"""
out = Path(__file__).with_name("demo.svg")
out.write_text(svg, encoding="utf-8")
print(f"wrote {out} ({len(svg)} bytes, {total:.1f}s loop)")
