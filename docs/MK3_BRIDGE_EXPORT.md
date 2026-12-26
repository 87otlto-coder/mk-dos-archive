# MK3 bridge export

One command writes everything that can be decoded from the original MS-DOS Mortal Kombat 3 as ScummBucketBridge bundles (`animbundle/1` and
`soundbundle/1`): fighters, moves, finishing moves, effects, stages with their layers, screens, sounds and music. It also writes a plain page
to look through all of it.

```powershell
npm run export:mk3 -- --game "F:\Dev\MKEXT\FIXTURES\mk3\mk3" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk3-classified"
```

Open `index.html` in the output with a double-click; it needs no server and no internet. `COVERAGE.md` gives the numbers by file and the guessed
waits by fighter. The game folder is only read. The command refuses a folder inside a Git checkout and replaces an older export of its own only
with `--replace`. The addresses belong to one MK3.EXE (SHA-256 `8aa7f3d4...`); any other file is refused.

| File | What it does |
|---|---|
| `headless/mk3-files.cjs`, `mk3-data.cjs` | read the containers, packed pictures and animation tables of `*.FTR`, and the records of DATA.MK3 |
| `headless/mk3-game.cjs` | opens the game and gives every picture its colours |
| `headless/mk3-animations.cjs`, `mk3-sprite-export.cjs` | play the animation tables, and write moves, effects and single pictures |
| `headless/mk3-moves.cjs` | what ScummBucket needs to list and place fighters: move families, walk and rest pose, start places |
| `headless/mk3-stages.cjs`, `mk3-screens.cjs` | build stages and screens as the program draws them |
| `headless/mk3-sounds.cjs`, `mk3-viewer.cjs` | sounds and music, and the page |
| `headless/mk3-library.json`, `mk3-sound-names.json` | our choices: English names, inputs, colours of shared pictures; the waits read from the program; what each sound is |

Nothing here was compared with a running game. The export was opened in ScummBucket on 26 December 2026; see "In ScummBucket".

## The files (proven)

| File | Contents |
|---|---|
| `MK3.EXE` | a 32-bit LE program at 0x290A4 behind the DOS4GW loader. It is the arcade code, translated: the old registers are variables at 0xc1aba to 0xc1af2 |
| 17 `*.FTR` | `MFIL` containers. Fifteen hold fighters, `STANCES.FTR` poses of all fighters, `MISC.FTR` words, blood and shared effects |
| `DATA.MK3` | 633 records without a directory. A table in the program gives the offsets |
| `MK3.ASG` | 29 WAV files behind each other: the sounds of the stages |
| `IMAGE/Track02.ogg` to `Track47.ogg` | 46 music tracks |

An `MFIL` chunk has a 32-byte header with a checksum over its bytes. All checksums and directories fit.

| Chunk | Contents |
|---|---|
| `FHDS`, `FDAT` | picture headers of 36 bytes, and packed pictures |
| `ATAB`, `ATYP` | animation table, and one byte per entry that says number, pointer or picture |
| `SSMP` + `SPEC`, `CSMP` + `CLAS` | sample numbers, and the same number of WAV files |
| `ATHD` | header of the animation table |

**Pictures** are packed as bits, first bit highest in each 32-bit word: skip, count and colours for every run, with a code for "one more" and
"one less" than the last colour. Each of the 21 picture types has its own number of colours and its first colour (0x407f8).

**DATA.MK3** holds 340 PBM and 76 ILBM pictures, 216 pictures made of runs, and one film. Two of these sets have 216 parts and are easy to mix up:

- **The logo film** (document P79) is the single record 23: 216 pictures of 320 x 200 with the dragon logo, 209 of them different. The word
  MIDWAY flies past in front of the dragon and comes back below it. The program sets no speed: the player at `0x2de34` shows one picture after another
  without a timer and without waiting for the screen, so it ran as fast as the computer. 15 pictures a second is our choice.
- **The chained pictures** (document P77) are 216 separate records in a runs format: "VS" written in fire, the ending of Shao Kahn, stage layers.

## Colours (proven unless said otherwise)

- The screen has 256 colours in banks (0xd18e8): player 1 from 0x80, player 2 from 0xB0, the stage from 0x00. A picture type falls in one bank.
- A list per fighter (0xd176c) names its colour records of 12 bytes: 0 normal, 1 the second clothes, 2 frozen, 3 second set or
  projectile, 4 to 7 the two fatalities (0x94104, 0x940f0), 8 the victory pose of Nightwolf, Stryker and Shang Tsung (0x7a50d), 9 animality, 10 friendship. Blood is at 0xd17b4 (a table of records: the colours are at the address in the record), Shang Tsung's changes at 0xd17fc, skeletons at 0xd1834.
- **Player 2.** When both players pick the same fighter, one of them wears entry 1 (0x4b2f1 compares the two choices, 0x4b294 loads the entry). A
  record names a bank, 0xB0 in entry 1, but this is only a default: the loader (0x42b5c) gets the bank of the player who wears the set. The export draws every
  fighter as player 1, so it puts entry 1 into bank 0x80. The first library (`mk3-archive`) used the bank of the record, so the clothes and skin of all 15
  `-p2` sets came out black; `mk3-archive-2` corrects this. The export now stops when a second set is mostly black or not filled while the first is not. Motaro and
  Shao Kahn have a second record too, but no player can pick them, so it is not exported. Noob Saibot has the same black record twice.
- **Shang Tsung's changes.** The first three pictures wear his own clothes. Before the last one the program changes the fighter and loads the clothes of the
  target (0x7e0e0, 0x7e221). Slot 72 is the same change backwards. There is one set of change colours per fighter, made for the first clothes.
- **Colours that change while something runs.** 212 colour records were listed; none of them goes into the colours of the stages, so no stage has colour
  cycling. What does change: a finishing move darkens every bank except the clothes of both fighters to 72/128 in seven steps (0x941c5, curve 0x7b371), over the
  moving pieces too; the words FIGHT!, FINISH HIM! and FINISH HER! swap two tables every 4 ticks (0x77db9). These two are exported. Not exported: other
  brightness curves at 0x7b2b5 to 0x7b3ff (fades and a dip to one half, 0x7650e), a red tint of one fighter in finishing moves (0x7ae1c, called at 0x8a889 and
  0x937c5) and the flashes when Shao Kahn dies (0x827ca), because one of its two tables is filled while the game runs.
- Sektor, Cyrax and Smoke share `ROBO.FTR` and Noob Saibot uses `KANO.FTR`; only the colours and some moves differ.
- Rubble of the stages takes the colours of the stage. Which stage belongs to which rubble was found by eye (estimated).

## Animations

The tables hold pictures and commands 0 to 15 (0x6e550, 0x6e77f): jump, turn, move, sound, call a routine, second picture and so on. Movement is stored for
the arcade screen and is scaled by 0.8 across and 0.78 down (0xba6b0, 0xbb010). Pictures are placed by the object position, so nothing bounces.

- **Order and place** of the pictures are read from the tables (proven).
- A projectile starts where its routine puts it: for example the low fireball of Liu Kang (slot 80, 0x9e98d) and the high one (slot 36, 0x9e9f1). The place is in the bundle.
- **Waits** are not in the tables. The routine that starts a move passes them: 0x6ecc9 plays with a given wait, 0x8473c is the strike of ordinary
  punches and kicks (its wait goes for the blow, and the wait before 0x962ae for the way back), 0x96392 lists the throws, 0x8a29f the animalities.
  Stances are at 0x4aeda, walks at 0x4af88 and 0x4afd0. One tick is 1/60 second; this number is read, not measured, so all timing stays "estimated".
- Where we found no wait, the export uses 4 ticks and says that this is a guess. If a wait was found only for the first part, it is used for the rest too.
- Throws are two-sided: the slots 38 to 54 of a victim belong to the thrower with that number, so the wait comes from the thrower.
- Names are our reading of the pictures and the code (estimated). Inputs come from the button table (proven).
- Pictures that no animation shows are "Animation fragments". Three of them are small versions for computers with little memory (chunk `FrmHdrs3`).

## Stages (layout proven, extras partly estimated)

Eleven stages. The setup is at 0xba59c, drawing at 0xba64c, things behind the fighters at 0xba5f4, the foreground at 0xba620, and the right end of the camera at 0xbf760.
Each layer moves at its own share of the camera. A layer that does not move (divisor 0) stands at its place on the screen and not on the floor. The floor
(0x1837c) shifts each row by its depth; the program copies rows without a limit at the edge, so the corners show parts of the next row, as here.
An uppercut leads from the Subway to the Street, from the Bank to the Rooftop, and from the Soul Chamber to the Balcony.

| Stage | What moves (pictures, ticks for each) | Added at the sides of the whole stage |
|---|---|---|
| Subway | three of five lamps go off at random (355, 356) with their light on the rails (353); the train (357) comes only in the finishing move (0xa4e07) | tunnel wall |
| Street | light in the sky (339 to 350, 6) | houses, road strip, city |
| Bank | nothing | city |
| Rooftop | two lights in the sky (309 to 316 and 317 to 328, 6) | city and sky |
| Balcony | torches (364 to 369, 4) | wall, darkness |
| Bridge | nothing | glass house at the left, sky |
| Soul Chamber | green light (540 to 551, 4) | rocks, far arches |
| Shao Kahn's Tower | nothing in a fight; the fall (410, 411, spikes) | tower wall, railings, night sky |
| Temple | candles (385 to 396, 4) and flames of the posts (381 to 384, 7) | arches, darkness |
| Graveyard | clouds at the moon (419 to 446, 5, then a rest) | gravestones, hills |
| Pit 3 | nothing in a fight; the fall (378 to 380, blades) | side walls |

- **Whole stage.** The game never shows a stage at full width, and the layers scroll at different speeds. The export lines them up as at the start of a round. Each
  layer has a role that we chose: a "single" thing stands there once; a "fill" or a "structure" that is too short is carried on with mirrored pieces of its
  own ends (`carry` in `mk3-stages.cjs`). The bundle says `arrangement: authored` and lists what was added. Every layer is also there unchanged.
- **Move the camera.** The page draws the layers live with the real scroll speeds, without anything of ours. It was compared with the export in all 11 stages at
  four places each: no pixel differs. Each stage bundle has the same facts under `extra.layers`.
- **Falls.** In the Pit the fighter falls past 13 chain links and 22 pieces of wall onto three blades (0x1a954, 0x4c794), in the Tower through six floors onto 28
  spikes (0x1aaa0, 0xa42f8). Pictures, speed and number are read; where the blades and spikes stand is estimated.
- Record 333 is a drawing sheet of the Rooftop's city, and 483 is the earth between two stages. No code was found that draws them. No people, birds, papers or
  other passing things were found in any stage.

## Screens

Most screens are single records. Fifteen are examples that we put together with the program's layout, such as the versus screen (0x25938). They are marked as examples and are not
counted as pictures. Records 151 to 166 look like a hidden space shooting game (estimated).

## Sounds and music

- The program has 435 sounds (0xd1eb0). Each has up to three takes, each in up to three versions; it uses rougher or shorter ones when memory is short.
- The files hold 673 different recordings: 644 in the `*.FTR` files and 29 in `MK3.ASG`. Each is one file in the library. Where several sound numbers
  play the same recording, the note names them all. The lesser versions are in a group of their own.
- For some sound numbers the files hold no recording. `COVERAGE.md` lists them.
- Fighters have voice tables at 0x71300, and stages their music at 0xc7d50. Names come from the code that plays a sound. Nobody has listened to them.

## In ScummBucket

`mk3-archive-3` has the same pictures, sounds and times as `mk3-archive-2`. It adds facts that ScummBucket needs:

- **Families** (estimated): every move is in one of the eight families of MK2, such as "Punches" or "Win and fatality". `family` in `mk3-library.json`
  overrules the number of the slot. Slot 0 is marked as the rest pose and slot 1 as the walk.
- **Ground** (proven): the distance from the object position to the ground comes from the table at 0x4b443, which 0x4b3ed uses, for each fighter. One value serves
  every move of a fighter.
- **Start places** (proven): 0x4aba6 puts the fighters 0x60 units from the left side of the view and from 0x18f. The ground line is the sum of the second and third word of the
  stage record (0xd1c60). The bundles of the whole stage and the start view hold both places as `extra.fighter_places`.
- **Order**: assets stand in the order of the game. The whole stage comes first in a stage. Letters and full figures are objects and not screens.

## Facts about the moves

`mk3-classified` has the same pictures, sounds and asset ids. It adds what MK1 and MK2 have, in the same form, so the bridge needs no rules for MK3. The
readings are in `mk3-facts.json`, each with the address of its routine; `mk3-facts.cjs` turns them into data, and `mk3-chains.cjs` reads the combinations from the
program. Everything was read from the code without running it, so **times, speeds, poses and follow-ups are estimated**. That a sound or a projectile
belongs to a move is read from its routine or from its animation table (proven); when it is heard is estimated.

- **Start, end and what follows** (`starts`, `ends`, `next`, `playback`): standing, ducking, air, floor or held. A move that keeps its last picture is `hold`.
- **Landings.** `*.022-landing` and `*.026-landing` show pictures of the jump again, as the program does (0x7e628, 0x7e49c). They are not counted as new pictures.
  The flips are written out for the 40 ticks in the air.
- **Length** (`length_ticks`): a single picture that belongs to a move is shown for its real wait. A few have no known wait; they stay still pictures of one second and give no length.
- **Travel** (`travel`): pixels per tick of a screen 320 wide. One unit of the game is 0.8 pixels across and 0.78 down. The pictures do not include this movement.
  `position.moves_object_by` is something else: what the animation table itself moves. When another move
  follows, the height is left out of it, because the program puts the fighter on the ground again (`height_of_the_table` keeps the value). A negative `gravity` means that the move gets faster.
  Not given: Sindel's take-off, which ends at a height and not after a time.
- **Events**: shouts by the kind of voice (0x70b72, 0x70dae), sounds of the fighter (0x71300), general sounds (0x70818), and the start of a projectile. Where the program takes
  one of several sounds at random, the first stands there and `sound_codes` lists all. Sounds that need a hit are left out. The flips also call sounds 0xc0 and 0xc1;
  these numbers are outside the list of the program, so they are left out.
- **Combinations** (`follow_ups`, proven): the lists at 0x9855b and 0x985a7 say which button leads from one strike to the next, with the ticks to press it. These lists also gave
  the waits of most combination parts. Nothing here plays a combination.
- **Throws** (`other_side`): the number of the animation that the other fighter plays.
- **Finishing moves** (`finishers`): the animations in the order of the routine (tables 0x8d13e and 0x8d17a), for both fighters. Smoke's first fatality (0x8d567) has no list yet.
- In five moves the projectile stood behind the fighter in one sequence, so the fighter vanished half-way: Sub-Zero's ice, Stryker's grenade, Sindel's fireball, Kung Lao's
  giant hat and Sonya's kiss. The projectile is now a sequence of its own in the same asset. Cyrax and Smoke got the throwing pose that all three robots use.
- Two titles were wrong and are corrected: Kung Lao's slot 80 is his teleport, and Kabal's slot 80 is his eye flash in the air.

## Not known

- What the first copy of the animation tables (`Anitab0`) is for. It differs from the two that the export uses, which are equal.
- How fast the logo film ran on a computer of the time. The program has no speed for it (see above).
- The waits listed as guesses in `COVERAGE.md`.
- Whether colours, speed and layout look the same in the running game.
- The texts of stories and endings are left out.
