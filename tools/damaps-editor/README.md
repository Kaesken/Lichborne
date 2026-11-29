# DaMaps Editor

A small Windows program for making and changing Da'Maps maps: rooms, the lines
between them, and place names. It saves `.damap` files. The official maps live
in the Da'Maps repository, [github.com/Kaesken/Da-Maps](https://github.com/Kaesken/Da-Maps)
(`maps/`), which Lichborne downloads.

## Pictures (roads, bridges, roofs)

The editor can paint a picture of each floor for Da'Maps to show under the
rooms, using the Clip Studio brushes in `brushes/`:

- **Surfaces.** A link can be a Road, Dirt path, Bridge (wood or stone) or
  River. Pick one in the toolbar's **as** list before drawing links, or set it
  afterwards: select rooms and choose **Path between them**, or pick it next to
  each neighbour in a room's panel. Linked rooms with the same surface become
  one smooth curve; where roads meet, the straightest pair carries on through.
  Roads and dirt paths keep every north/south/east/west leg dead straight and
  turn at a sharp corner where two such legs meet; a leg at an angle curves,
  leaving and joining the straight legs beside it in their direction. Rivers always curve. Bridges go straight from room to
  room and turn at an angle.
- **Roofs.** Tick **Roof** on a room (or select several and click **Give them a
  roof**). Linked rooms with a roof share one roof shaped to all of them, with
  its ridge running room to room. **Raise roof** gives an upper storey its own
  roof, drawn standing on top of the roof it joins (rooms stay linked); raise
  again for another storey, **Lower roof** to come down. A room's `raised` is
  the number of storeys (older files wrote `true`, read as 1). Each roof
  carries on under the higher roofs linked to it, and four rooms linked in a
  ring have the courtyard between them roofed over. To keep two linked roofs apart otherwise, unlink them.
- **🖼 Picture** (P) shows it under the rooms as you work.
- **View → Light background** gives the editor a light look, for anyone who plays Lichborne in a light theme. The picture is then shown brightened, the way Lichborne brightens it (`LIGHT_PICTURE_FILTER` in `damapFormat.ts`, shared by both), but **Make picture** always saves the normal version.
- **Lines are coloured by move**, with Lichborne's own `classifyMove`
  (`daMapsData.ts`): compass moves plain, climbs and every other move (go, up,
  out, swim…) in Lichborne's Classic / Classic Light `--map-arc-vertical` and
  `--map-arc-special` colours. A dashed line is a one-way exit.
- **Saving makes the picture**: after the map is written, `autoPictures` paints
  the floors whose picture is missing or older than the map (by `artStamp`),
  from a copy of the map as saved, and writes the art entries back into the
  file. A hand-painted picture is replaced only if you say so (asked once per
  map). **🖌 Make picture** still paints every floor.
- **🌳 Materials** (M) places Kaesken's Clip Studio pictures on the map:
  water, plazas and market stalls, docks, other (cemeteries), trees,
  transportation. The images are in `materials/<group>/` (32 px per map unit,
  like the brushes) and listed in `src/materials.ts`, which says where each
  group is painted (under the roads, over them but under roofs, or on top).
  A map stores each placement in its `materials` list (item, centre, floor,
  scale, turn), `paint.ts` paints them into the picture, and `artStamp`
  counts them, so a moved tree makes the picture out of date. Lichborne never
  reads the list: it only shows the finished picture. In the editor the
  floor's paths and roofs are painted as two canvases covering what's on
  screen, at the screen's own resolution (so they're sharp at any zoom), and
  painted again when the view settles; anything off screen is skipped, and a
  straight run of road is drawn as one piece. Each material is
  shown as its own full-size image between them (under, trees, over), so it
  stays sharp and moves without repainting anything. Over them all is a box
  per material to drag, with corner handles to resize and a round one to
  turn.
- **👁 Preview** (View → Preview in Lichborne…) opens a window that runs
  Lichborne's own Da'Maps view (`DaMapsView`, unchanged) on the map being
  edited, unsaved changes and a freshly painted picture included, in Lichborne's
  Classic dark or Classic Light theme to match the editor's background. It's a
  look only: commands go nowhere. `preview-preload.ts` answers the view's
  `daMaps*` calls with what the editor sent (`pv-data` in main), and the view's
  **Update** button asks the editor for the map again. It opens on a room
  matched to Lich; a map with none is opened through Global, the way a player
  would. A picture that isn't beside the map is fetched from the Da-Maps
  repository's `art/`, as Lichborne does.
- **Make picture** (in the map's panel) saves a WebP per floor in an `art`
  folder beside your maps (the repository's `art/` when the map is in `maps/`)
  and records it in the map. The panel says when a picture is older than the
  map. Push the .damap to `maps/` and the picture to `art/` together.

## Using it

1. Open the **DaMaps Editor** shortcut. The program lives in a `Program` folder
   beside your `My Maps` folder (`build.mjs --pack --dir` makes it; the
   single-file portable exe works too but starts slowly, because it unpacks
   itself every time).
2. Open a map from the **My Maps** folder beside the program (**File → Open…**),
   start a new one (**File → New map**), or **File → Import Genie map…**.
3. Edit with the four tools:
   - **Select (V)**: click a room to edit it on the right; drag to move; drag on empty space to select several.
   - **Room (R)**: click to place a room. Shift-click places one and links it to the selected room.
     Clicking the selected room again deselects it (dragging it still moves it).
   - **Link (L)**: drag from one room to another for exits both ways (hold Shift for one way, Ctrl to unlink). Or select rooms and click **Unlink them**.
   - **Label (T)**: click to place a place name.
4. Give every room its title and description exactly as the game shows them.
   That's how Da'Maps finds where you are.
5. **Save**. Maps go to the **My Maps** folder beside the program unless you pick somewhere else.
6. Put the `.damap` file in the Da'Maps repository's `maps/` folder and push.
   Players get it the next time they click **⇩ Update** in Da'Maps; no new
   Lichborne is needed.

**Trying maps before you push them:** start Lichborne with
`LICHBORNE_DAMAPS_DIR` set to your map folder (the DaMaps-start launcher sets it
to `My Maps`). Da'Maps then uses that folder instead of the download, and its
**⇩ Update** button becomes **↺ Reload**: save in the editor, click Reload, and
Lichborne rebuilds from your files. Nothing is downloaded and nothing in the
folder is changed.

Name the `.damap` files however you like; pictures are named after the file
(`Crossing.damap` → `Crossing@0.webp`). Inside each map, a hidden link key (its
`file` field, e.g. `Map1_Crossing.xml`, a name kept from the Genie maps these
came from) is how Da'Maps, Latest maps and other maps know it. The editor
doesn't show it: an existing map keeps its own, and a new map (or one saved as
a copy) is given a unique one when it's saved. **Attach to Map** on a room
attaches it to another map: players click the square to open that map, and the
target's link key is what's saved.

## Getting the latest maps

**⇩ Latest maps** (or File → Get latest maps…) downloads the official maps from
the Da'Maps repository (`maps/` on `main`) into the map folder. Maps are matched
by link name, so renamed files are fine. A map changed since it was last
downloaded is only replaced if you say so. The list of maps is `maps/index.json`,
which the repository's workflow rewrites on every push; it is read from GitHub's
file server, which doesn't limit people without a GitHub login.

## Sharing it

`--pack --installer` makes `DaMaps-Editor-Setup-<version>.exe` from
[installer.nsi](installer.nsi) (our own NSIS script: electron-builder's NSIS
target needs Wine when built off Windows, makensis doesn't). It installs for the
current user, adds Start menu and optional desktop shortcuts, an uninstaller (in
Settings → Apps and on the Start menu), and the installed editor keeps maps in
`Documents\DaMaps`. It isn't code signed, so Windows warns on first run.

## The icon

`icon/icon.svg` (the full drawing, used from 48 px up) and `icon/icon-small.svg`
(bolder and simpler, for 16–40 px) are the sources. `icon/icon.ico` holds every
size and `icon/icon.png` is the 256 px window icon; remake them after changing
an SVG:

```
cd tools/damaps-editor/icon
for s in 48 64 128 256; do rsvg-convert -w $s -h $s icon.svg -o $s.png; done
for s in 16 20 24 32 40; do rsvg-convert -w $s -h $s icon-small.svg -o $s.png; done
# then pack the nine PNGs into icon.ico (one PNG per entry), and copy 256.png to icon.png
```

`build.mjs` writes the .ico into the program file with resedit (electron-builder
would need Windows tools for that), and the installer and uninstaller use it too.

## Lich room numbers

On each room the editor shows the **Lich room** Da'Maps matches it to, worked
out with Lichborne's own matcher from the room's title, description and exits.
Matching looks at one map at a time, so the editor gets the same numbers
Lichborne does with the same Lich map. A **?** with an amber outline means no
match. Lich's map is read (never changed) from the usual Lich folders
(`C:\Ruby4Lich5\Lich5`, `~/Lich5`) or one picked with **File → Choose Lich
folder…**, remembered in `settings.json` in the editor's user data. Nothing is
written into the map: a number typed in **Lich room #** is the only one stored,
and it overrides the match. **View → Show Lich room numbers** turns the
numbers off. The map panel says how many rooms matched, and **Show unmatched**
selects the rest.

## Updates

Everything is published from the Da-Maps repository
([editorUpdate.ts](src/editorUpdate.ts)):

- **Small updates.** `editor/version.json` names the newest version and the
  Electron it was built for; `editor/app.asar` is the editor itself (~400 KB).
  When the Electron matches, an installed editor downloads that one file, checks
  its size and SHA-256 and starts a helper (a windowless copy of the editor's
  own program in Node mode, run from the temp folder). The editor closes (asking
  about unsaved changes as usual); the helper waits for it, moves the file over
  `resources\app.asar` and reopens it. It logs to `%TEMP%\DaMaps Editor update\update.log`.
- **Full installs.** Releases tagged `editor-v<version>` carry
  `DaMaps-Editor-Setup-<version>.exe`, for a first install or when Electron
  changed, or when `version.json` says `"full": true` (the program file itself
  changed, such as its icon). The helper then runs that installer silently over the editor's folder
  (`/S /UPDATE /D=<folder>`); the installer waits for it to close and reopens it.

The editor checks a few seconds after it opens (it says nothing unless there's
something newer) and from Help → Check for updates. Run from source, as the old
portable exe, or from a folder it can't write to, it only offers the download page.

**To publish a version:** raise `version` in [package.json](package.json) and
push to the `damaps` branch, then on Da-Maps open **Actions → Publish DaMaps
Editor → Run workflow** (with a line for "What's new"). That builds the editor on
GitHub, makes the release with the installer, and commits `editor/`. Doing it on
GitHub avoids the web page's 25 MB upload limit. Lichborne reads none of this
(`.gitattributes` leaves `editor/` out of its maps zip).

## Building it

```
node tools/damaps-editor/build.mjs               # build into tools/damaps-editor/dist
npx electron tools/damaps-editor/dist            # run it
node tools/damaps-editor/build.mjs --pack --installer  # an installer to share (release/DaMaps-Editor-Setup-<version>.exe)
node tools/damaps-editor/build.mjs --pack --dir  # the program folder (release/win-unpacked); starts fast
node tools/damaps-editor/build.mjs --pack        # one portable .exe (starts slowly: it unpacks itself each time)
node tools/damaps-editor/build.mjs --pack --zip  # or a zip of the program folder
```

The file format and its checks are in
[`damaps/build/damapFormat.ts`](../../src/renderer/components/panels/damaps/build/damapFormat.ts), shared with the
Da'Maps build, so the editor saves exactly what the build reads.
