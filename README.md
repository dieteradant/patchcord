# Patchcord

A Game Boy Color emulator for the browser with an online link cable and a 3D view, made for the English
versions of Pokémon Gold and Silver. Players bring their own ROM. No games or game art are included, and
ROMs and saves never leave the player's browser.

## Run it

    npm start

Then open http://localhost:8123. It needs Node 20 or later and has no packages to install.

To let others reach it, run `HOST=0.0.0.0 npm start` and share your address, or put it behind an HTTPS
reverse proxy that passes WebSocket upgrades for `/room`. Set `PORT` to change the port.

### Page and relay in separate places

The page in `public/` works on any static host, but rooms need `server.js` running somewhere. `npm run publish-page`
sends the committed page to the `gh-pages` branch. To connect the two, put the relay's address in the
`patchcord-relay` tag in `public/index.html`, and start the relay with the page's origin allowed:

    HOST=0.0.0.0 ALLOWED_ORIGINS=https://name.github.io npm start

The relay needs HTTPS in front of it, because an HTTPS page can only open `wss://` connections.

## Play together

1. One player opens the menu and chooses New room, then Copy invite link.
2. Friends on the same map show up in your world.
3. Choose Plug in cable next to a friend. When they accept, use the game's own link attendants.

Each transferred byte takes one round trip, so a trade is slower between distant players.

## New assets

Trees, grass, water, ground and player figures are original to this project and coloured by the game's live
palettes, so time of day carries over. Buildings, signs and characters are shaped from the player's own ROM
while it runs. To replace those, choose Export tiles, repaint the PNG at any whole-number scale, and load
the PNG and JSON back. Only load or share art you have the rights to.

## Battles

Battles are staged in 3D where the player was standing. The two pictures are cut out of the running game and
given a rounded thickness, so they are still the art from the player's own ROM, and attack effects, shakes and
faints carry over. Drag to turn the camera. To try it in Meadow, walk through the tall grass.

## Bag and party

Both menus open in the same clearing, with the game's own list on a panel beside it. The bag is cut out of the
picture and swings round when another pocket opens. The creatures of the party stand in a group, and the selected
one steps forward. They are the small icons the game shows in its list, given thickness. In Meadow, press B for
the bag and Start for the party.

## Stats and PC boxes

A creature's stats page and the lists for storing, taking out and moving creatures work the same way: the creature
stands in the clearing at full size, and the numbers or the list are on the panel. While you browse a box the games
draw every creature in orange. The 3D view gives each one its own colours, read from your cartridge. In Meadow,
press A on a creature of the party for its stats, and A in front of a house door for the boxes.

## Code

| File | Role |
| --- | --- |
| `public/js/gb.js`, `cart.js`, `apu.js` | The emulator |
| `public/js/link.js` | Link cable timing over a slow network |
| `public/js/world.js` | Reads the loaded map and checks it against the screen |
| `public/js/battle.js` | Recognises battles and takes the picture apart |
| `public/js/menu.js` | Does the same for the bag, the party, stats and boxes |
| `public/js/cutout.js` | Cuts a drawing out of its background and gives it thickness |
| `public/js/scene.js` | Decides which of these is on screen |
| `public/js/models.js`, `render3d.js` | Models, scene building, WebGL 2 drawing |
| `public/js/pack.js` | Texture pack export and import |
| `server.js` | Static files and the room relay |
| `tools/build-demo.js` | Builds Meadow, the original test cartridge |

Run `npm test` for the tests, and `npm run demo` to rebuild the test cartridge.

## Known limits

- Tested with purpose-made cartridges only, not yet with a real Gold or Silver ROM.
- Other full screens, such as the Pokédex, the PC's own menu, the list for changing boxes and the town map, are
  shown in 2D, with smoothed pixels in Remastered.
- Texture packs do not change the creatures or the bag.
- Other languages, Crystal and other games fall back to 2D.
