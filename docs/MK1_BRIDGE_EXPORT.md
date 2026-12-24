# MK1 bridge export

Roadmap step 2. One command writes everything that can be decoded from the original MS-DOS Mortal Kombat 1 as
ScummBucketBridge bundles (`animbundle/1` and `soundbundle/1`): fighters, effects, stages with every layer, screens, title,
biography and ending pictures, and all sound files.

```powershell
npm run export:mk1 -- --game "F:\Dev\MKEXT\FIXTURES\mk1\mk1" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk1-archive"
```

`--fighter KANO` writes only that fighter's own sequences. The game folder is only read. The output holds game art: the
command refuses a folder inside a Git checkout, and replaces an older export of its own only with `--replace`.
`--grouped` writes only the assets that have a group. That is everything in MK1 now.
`COVERAGE.md` in the output says what the export covers and what is missing.

| File | What it does |
|---|---|
| `headless/mk1-game.cjs` | reads pictures, colour tables, animation streams, stage layers and sound tables from the game files |
| `headless/mk1-formats.cjs` | the file formats, tested on made-up data |
| `headless/mk1-stages.cjs` | builds a fighting stage as the game draws it, for any time and camera position |
| `headless/mk1-stage-export.cjs` | writes the stages, camera rides and moving pieces |
| `headless/mk1-bridge-library.json` | our choices (colour rules, object groups, English names) and the waits read from the program |
| `headless/mk1-classification.json` | what belongs together, what a move is for and what follows it, facings, floor line and timed events |
| `headless/mk1-facts.cjs` | puts those readings and the measured facts beside each sequence |
| `headless/mk1-bridge-export.cjs` | writes the bundles and the coverage report |

## Groups, moves and places

All ten fighters, the stages and the sounds have these facts. Each fact has its own label, so a proven position is not mixed up with an
estimated purpose.

- **Groups.** `classification.json` gives each entry a `group`. A group says what belongs together; `category` still says what it is.
  `asset_ids: "stable"` promises that an entry keeps its name, so the bridge can derive a lasting number from it.
  `order` is its place in lists: the groups in their own order, with animation fragments at the end.
- **`extra.move`:** family, start and end state, playback (`loop`, `once`, `hold`), the bundle that usually follows, and length.
  `action` names the plain walk (`walk`) and the rest pose (`idle`); `first` marks the move a family opens with. Families are labels from `mk1-classification.json`, not a fixed list. States and follow-ups are our reading (estimated).
- **Animation fragments** (`mk1:kano-fragments`): every partial sequence, and every sequence whose purpose is unknown.
- **`extra.events`:** when parts start, the knife appears, or a sound plays. That they happen is read from the program. The
  time follows from the waits and was not compared with a running game (`time_status: estimated`).
- **`extra.facing`:** the side the pictures were drawn facing. There is one set of pictures; the other side is their mirror image.
- **`extra.position`:** kept apart from facing and travel. The frame `anchor` is the game's object position. `placement_offset` goes
  from there to the floor line (Kano: 112 rows; from 109 for Sonya to 136 for Goro, the same in every sequence of a fighter). `ground_contact` is the lowest visible row of each frame.
  `moves_object_by` is what the animation itself adds to the position. Walking speed is in `extra.move.travel`.
- **Stage people** have `extra.homes`: where they stand in the full-width picture, and their place in the drawing order.
  The empty Courtyard is our arrangement (`arrangement: authored`); every piece left in it stands where the game has it.
- **Jumps** last 40 ticks, the time in the air that follows from the program's speed and gravity. The pictures are written out for that
  long, so a jump flip is not a loop. The rise is not in the pictures; `extra.move.travel` states it.
- **Goro and Shang Tsung** have slot lists of their own (`ownMoves`), so the shared move rules do not touch them. Goro has no backward
  walk. Shang Tsung glides, and has no fixed speed.
- **Reptile** has no pictures of his own: he is the shared ninja in green, so his library entry holds only the shared moves.
- **People in the other stages.** Only the Courtyard and the Throne Room have living people. The empty Throne Room shows the wall
  through the throne, as the game has no picture of its seat. The statues in the Warrior Shrine, the bodies in The Pit and the
  Buddha and guards at the Palace Gates are scenery; taking out the last two would leave holes, so they stay.
- **Walking backwards** is its own sequence (slot 3): same facing, 1.6 pixels a tick against 2.0 forwards.

## What is proven

Run on the original files on 2026-12-22 and 2026-12-23. Contact sheets of the picture sets and of samples of the finished bundles were looked at.

- **Pictures.** Every named picture decodes: 1,949 in the sprite files, 595 stage blocks, 157 title, biography and ending
  frames. Together 2,699 distinct pictures and all but 680 of the 5,930,846 bytes in the listed picture files.
- **Animation streams.** After an end mark a stream often goes on with its next part (the way back from a kick). The tables of
  all ten fighters are read with those parts. Effects have their own streams outside the tables. `NULL_IMAGE` in a piece list is
  an empty piece.
- **Colours.** A picture header may carry its own colour table. That is proven, and so is the same table for the rest of the set.
- **Stages.** A `*BMOD` record places blocks: depth in the high byte of the first word, mirror flag in bit 4, colour table from
  the low bits of the first word and the high bits of the last. Every layer decodes at full width. A `*_MOD` record lists the
  layers of a stage, front to back, with their positions, the sky colour, floor line, camera start and limits, a table of scroll
  speeds and a set-up routine. All cameras start at the same x, so the layers line up exactly at the start of a fight.
- **Moving stage pieces.** Read from the set-up routines and drawn with them; the results were looked at. Courtyard: monks, six
  pictures, 8 ticks each, top left corner kept in place. Palace Gates: three kinds of flame, 4 ticks each, and three drifting
  clouds. The Pit: moon, mountains, ten clouds and one of eight silhouettes picked at random. Warrior Shrine: moon. Goro's Lair:
  six pairs of eyes, 8 ticks. Throne Room: Shang Tsung, whose head follows the camera.
- The full-width pictures of The Pit and Palace Gates, and their fight-start views, are ScummBucket scenes in which every cloud,
  torch and silhouette is a separate moving piece (`scene/scene.json` in the bundle). Speeds and waits come from the program.
  Ours: the clouds go on over the full width (the game draws only one screen of sky), all eight silhouettes take a turn (the game
  picks one and sends it past twice), and the Palace clouds move 0.4% slower so that the scene repeats without a jump.
- **Clapping.** `DO_A11_BACKGROUND` picks a reaction from a table by stage once a fighter has won the round. In the Courtyard the monks
  change from the sway table to the clap table (8 ticks a picture). In the Throne Room Shang Tsung starts `EMPEROR_CLAP` (5 ticks
  a picture). Both last until the stage goes away. The full-width pictures alternate 576 ticks of rest with some clapping; that
  rhythm is ours. Shang Tsung in the Courtyard and the guards have one picture each, so they stand still.
- **The empty Courtyard.** Every person or row is an asset of its own with its place and drawing order. The four guards are put together a
  little differently by the game, so each has its own picture. The empty stage is a scene in which the scenery in front of the people is a
  separate layer. Between its two walls a strip (x 175 to 679, y 140 to 156 of the full-width picture) has the sky colour: the game has no
  picture there and the monks hide it. Shang Tsung's throne is part of his picture.
- People in the Courtyard, Shang Tsung on his throne and the eyes in Goro's Lair are separate pieces of those scenes.
- Full-width pictures end at the bottom of the lowest screen of the game. The separate layers still show what lies below.
- Nothing moves by itself in Warrior Shrine. Before the end of a round only Shang Tsung's head moves in the Throne Room, and it
  follows the camera.
- **Moves in several parts.** A slot's parts are one move. The program plays a part, waits for a hit, a button or the landing, and
  plays on. The export joins them; `extra.parts` in each bundle says where each part starts and how long the program holds it.
  Example: Liu Kang's fireball is part 1, part 2 while the fireball appears, a hold of 32 ticks, then one last picture.
- **Picture files.** `MKTITLE1.GRA` and 26 others hold colour groups and LZW pictures. Their pixel values count from 0;
  sprites and stage blocks count from 1.
- **Placement and timer.** A header's x and y give the object position inside the picture. The game timer runs at 60 Hz.

## What is estimated

- **Timing.** Many waits and holds are read from the program; each bundle names the routine. The rest use 4 ticks, the most common
  wait. None were compared with a running game.
- **Some colours.** Tables chosen by name, such as fatality lightning, ripped heads and the number fonts. Letters are shown in
  white because the game picks their colour. Sonya's ripped head uses one colour past the end of her table.
- **Reptile.** He has no pictures of his own. He gets the shared ninja moves in his green colour table.
- **Moves that a player can cut short or hold.** The joined moves show a miss: no hit, no extra press. A block is shown for 20 ticks.
- **Camera rides.** The speed of the camera is our choice, and its up and down movement in jumps is left out. The game starts each
  pair of eyes at a random point; the points here are ours.
- **Music.** Files 001 to 01F are listed as music because of their number and length.
- **English names.** Our reading of the original names, which are kept in each bundle.

## What is unknown

- `SAMPLES.DAT`: 311,976 bytes, not plain 8-bit sound for the most part, and not named in the game program.
- 680 bytes at offset 36,476 in `MISC.GRA`.
- 25 stage blocks that no layer uses: decoded, but their colours are unknown.
- What 169 of the sound files are used for.
- The waits of some later parts, such as the falls after a throw.
- How a thrown body (slots 71 to 74) gets from the air to the floor. These moves name no next move, because the bounce would hang in the air.
- Kano's knife: the flying pictures are drawn up to about 130 pixels ahead of its position, the hit pictures at the position. A scene needs a
  separate position for the hit.
