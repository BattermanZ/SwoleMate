# Prototype, December 2026

A clickable drawing of the screens this build changes, in the app's own look, on invented data. It is the contract for shapes, sizes, positions and wording: a screen built from a ticket matches the screen here at the same width.

## Run it

```sh
python3 prototype/serve.py        # port 2470, every interface, never cached
```

Open `http://<this machine>:2470/index.html` for the list of every screen and state. Each one has its own address: `app.html?s=<screen>&v=<a|b>&st=<state>&id=<name or id>`. The dark bar at the top of a page belongs to the prototype. It switches arrangement and state.

Port 2470 is also the app's own client port, so stop the app's client first (`just dev-stop`).

## What the owner picked

- Live session: arrangement **A**, the strip on top.
- Progress: arrangement **A**, the exercise list.

Arrangement B of both screens stays reachable with `v=b`, labelled "not picked". Build A.

## Files

- `data.js`: the invented data. One rule makes all of it: each exercise has a series of best sets, and each session takes the next value.
- `app.js`: routing, the shell, shared helpers, the live session.
- `pages.js`: Progress, one exercise, History, exercise names, Plans, More.
- `app.css`: tokens and shapes copied from `client/src/app.css` and the components' own styles.

Settings, Backups, Help and Admin do not change in this build and are not drawn.
