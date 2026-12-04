# Optical Setup Studio

A LEGO-style, in-browser builder for optical breadboard setups, by 3D-Tech studio.

**Live:** https://lmaryasin.github.io/optical-setup-studio/

- Pick a **Newport** or **Thorlabs** breadboard (the 10 most common of each, exact hole patterns) as the platform.
- **Drag** components from the library; they **snap to the nearest tapped hole** (hold **Alt** for free placement).
- **Stack** parts LEGO-style: drop a mirror mount or collimator onto a post/pedestal and it clicks on top; `[` / `]` slide it along the post.
- **Rotate or tilt** by dragging the selected part’s red X, green Y or blue Z ring. Each drag snaps in 5° increments about its mounting point. Inspector offers board axes and part-local axes. `R` shows or hides the rings. Choose `X`, `Y` or `Z`, then use the left and right arrows for one step. Escape cancels an active drag. Duplicate (`Ctrl+D`), delete and undo/redo remain available.
- **Cover**: draw a rectangle or any closed contour on the board (snaps to the half-pitch grid) and raise it to 75 / 150 / 225 mm (visual, 4 mm walls; warns if a part is taller than the cover).
- **BOM**: live parts list with quantities, vendor links and list prices; export CSV.
- **Your own parts**: `＋ Import custom element` loads a STEP file, lets you turn it upright and put it in an existing or new category (optionally stackable). The file is read inside the browser (OpenCascade/WebAssembly) and kept only in that browser; `⤓` downloads the GLB, thumbnail and library entry so it can be added to the shared library.
- The current setup is autosaved in your browser.

## Library
- `library/library.json` — components (GLB meshes in mm, Y-up, with orientation + stacking anchors).
- `library/breadboards/index.json` + `library/breadboards/<id>/holes.json` — breadboards generated from vendor-published dimensions.

To add parts, see **[CONTRIBUTING.md](CONTRIBUTING.md)** (written so an AI assistant can follow it).

## Run locally
```
python3 -m http.server 8000
# open http://localhost:8000
```
(The page must be served over HTTP; opening `index.html` directly from disk won't load the models.)

## Notes
- Component meshes come from manufacturers' CAD models and are included only to visualise layouts; they remain the property of their manufacturers. STEP files are not distributed here.
- Breadboard geometry is generated from published dimensions; a few hole patterns are flagged as assumed in their notes.
- Prices are list prices captured from vendor websites and may be out of date.
- Built with [three.js](https://threejs.org) (MIT, vendored in `app/vendor/three`).
