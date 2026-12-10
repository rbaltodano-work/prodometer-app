# Houston offline kit

Everything a Windows computer needs from the internet to work on Houston, except the
Microsoft C++ Build Tools, which Microsoft does not allow to be redistributed.

This branch has no history in common with `main`. Do not merge it.

| Folder | Contents | Made with |
|---|---|---|
| `node/` | Node.js v26.15.0 (LTS) for Windows x64, and its SHA-256 from nodejs.org | Downloaded from nodejs.org/dist and checked against SHASUMS256.txt |
| `npm-cache/` | Every package in `package-lock.json`, including the Windows x64 native packages | `npm ci --cache npm-cache --os=win32 --cpu=x64`, then again for macOS |
| `cargo-vendor/` | Source of every crate in `Cargo.lock` | `cargo vendor --locked` |

Made on 2026-12-10 from `main` at 883c2f0.

## Use

From the Houston repository on Windows, double-click `tools\setup\offline-windows.cmd`.
It checks this branch out beside the repository as `houston-offline-kit`, installs Node.js
for the current user (no administrator), installs the packages from `npm-cache`, points
Cargo at `cargo-vendor` and runs the checks.

## When it goes stale

If `package-lock.json` or `Cargo.lock` changes on `main`, the kit must be rebuilt on a
computer with the internet, or the offline install fails on the new package.

## Licences

Node.js: MIT and others, see `LICENSE` inside the zip. Each npm package and crate carries
its own licence in its archive or folder.
