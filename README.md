# Work Hours

A small Windows desktop timer for your work day. It walks you through your day as work and break intervals, adds up your hours toward a weekly or monthly goal, and docks to the edge of your screen while you work.

<p>
  <img src="docs/today.png" width="32%" alt="Today: the running interval, when the day ends, and the controls">
  <img src="docs/progress.png" width="32%" alt="Progress: hours per day this week">
  <img src="docs/schedule.png" width="32%" alt="Schedule: goal, work week and timer settings">
</p>

## Features

- **Day plans:** build plans out of work and break intervals ("Full day", "Short day", …) and pick one per weekday.
- **Goals:** weekly or monthly. In **Automatic** mode you only choose which days you work: each day gets the plan that fits what your goal still needs, cut to the exact minutes, so the finish time is when you're really done.
- **Progress:** hours per day, per week and per month. Click a day to add time you worked without the timer, or to remove some.
- **Accurate time:** work is saved on the day it happened. A session that runs past midnight, or is paused overnight, is split between the days.
- **Floating bar and edge tab:** shrink the window into a small bar, or dock it to a screen edge as a tab that opens when you click it.
- **Sit / stand reminder:** alternates sitting and standing while you work (not on breaks), with lengths you choose.
- **Status colors:** the timer, the docked tab and the taskbar icon change color to show sitting, standing, break or paused. Pick a theme or your own colors.
- **Scrin.io (optional):** if [Scrin.io](https://scrin.io) is installed, its tracking starts and stops with your work intervals. Everything else works without it.
- **Private:** no account and no server. Your data stays on your PC (`%APPDATA%\work-hours`), and you can export or import a backup from the Data tab.

## Install

Download the latest installer from [Releases](https://github.com/Ahmad-AbuGhazaleh/work-hours/releases):

- `Work Hours Setup x.y.z x64.exe` for most PCs (Intel / AMD)
- `Work Hours Setup x.y.z arm64.exe` for ARM PCs (e.g. Snapdragon)

The installer isn't code-signed, so Windows may show "Windows protected your PC". Click **More info**, then **Run anyway**.

Installing a newer version updates the app in place and keeps your data.

## Run from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm start            # run the app
npm run dist         # build an installer for this PC into dist/
npm run dist:x64     # build for Intel / AMD PCs
npm run dist:arm64   # build for ARM PCs
```

`index.html` also opens directly in a browser, without the desktop features, which is handy for trying out changes.

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The app itself: plain HTML, CSS and JavaScript, no framework |
| `desktop/` | The Electron shell: window modes, edge tab, tray, taskbar badge |
| `tools/` | Scrin.io helpers (Windows UI Automation and reading its local logs) |

## License

[MIT](LICENSE) © Ahmad Abu Ghazaleh
