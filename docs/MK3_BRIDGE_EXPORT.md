# MK3 bridge export

One command writes everything that can be decoded from the original MS-DOS Mortal Kombat 3 as ScummBucketBridge bundles (`animbundle/1` and
`soundbundle/1`): fighters, moves, finishing moves, effects, stages with their layers, screens, sounds and music. It also writes a plain page
to look through all of it.

```powershell
npm run export:mk3 -- --game "F:\Dev\MKEXT\FIXTURES\mk3\mk3" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk3-archive-2"
```

Open `index.html` in the output with a double-click; it needs no server and no internet. `COVERAGE.md` gives the numbers by file and the guessed
waits by fighter. The game folder is only read. The command refuses a folder inside a Git checkout and replaces an older export of its own only
with `--replace`. The addresses belong to one MK3.EXE (SHA-256 `8aa7f3d4...`); any other file is refused.

| File | What it does |
|---|---|
| `headless/mk3-files.cjs`, `mk3-data.cjs` | read the containers, packed pictures and animation tables of `*.FTR`, and the records of DATA.MK3 |
| `headless/mk3-game.cjs` | opens the game and gives every picture its colours |
| `headless/mk3-animations.cjs`, `mk3-sprite-export.cjs` | play the animation tables, and write moves, effects and single pictures |
| `headless/mk3-stages.cjs`, `mk3-screens.cjs` | build stages and screens as the program draws them |
| `headless/mk3-sounds.cjs`, `mk3-viewer.cjs` | sounds and music, and the page |
| `headless/mk3-library.json`, `mk3-sound-names.json` | our choices: English names, inputs, colours of shared pictures; the waits read from the program; what each sound is |

Nothing here was compared with a running game. The export was not tried in ScummBucket.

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

- **The logo film** (document P79) is the single record 23: 216 pictures of 320 x 200 with the dragon logo, 209 of them different.
- **The chained pictures** (document P77) are 216 separate records in a runs format: "VS" written in fire, the ending of Shao Kahn, stage layers.

## Colours (proven unless said otherwise)

- The screen has 256 colours in banks (0xd18e8): player 1 from 0x80, player 2 from 0xB0, the stage from 0x00. A picture type falls in one bank.
- A list per fighter (0xd176c) names its colour records of 12 bytes: 0 normal, 1 the second clothes, 2 frozen, 3 second set or
  projectile, 4 to 7 the two fatalities, 8 flash, 9 animality, 10 friendship. Blood is at 0xd17b4, Shang Tsung's changes at 0xd17fc, skeletons at 0xd1834.
- **Player 2.** When both players pick the same fighter, one of them wears entry 1 (0x4b2f1 compares the two choices, 0x4b294 loads the entry). A
  record names a bank, 0xB0 in entry 1, but this is only a default: the loader (0x42b5c) gets the bank of the player who wears the set. The export draws every
  fighter as player 1, so it puts entry 1 into bank 0x80. The first library (`mk3-archive`) used the bank of the record, so the clothes and skin of all 15
  `-p2` sets came out black; `mk3-archive-2` corrects this. The export now stops when a second set is mostly black or not filled while the first is not. Motaro and
  Shao Kahn have a second record too, but no player can pick them, so it is not exported. Noob Saibot has the same black record twice.
- Sektor, Cyrax and Smoke share `ROBO.FTR` and Noob Saibot uses `KANO.FTR`; only the colours and some moves differ.
- Rubble of the stages takes the colours of the stage. Which stage belongs to which rubble was found by eye (estimated).

## Animations

The tables hold pictures and commands 0 to 15 (0x6e550, 0x6e77f): jump, turn, move, sound, call a routine, second picture and so on. Movement is stored for
the arcade screen and is scaled by 0.8 across and 0.78 down (0xba6b0, 0xbb010). Pictures are placed by the object position, so nothing bounces.

- **Order and place** of the pictures are read from the tables (proven).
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

## Screens

Most screens are single records. Fifteen are examples that we put together with the program's layout, such as the versus screen (0x25938). They are marked as examples and are not
counted as pictures. Records 151 to 166 look like a hidden space shooting game (estimated).

## Sounds and music

- The program has 435 sounds (0xd1eb0). Each has up to three takes, each in up to three versions; it uses rougher or shorter ones when memory is short.
- The files hold 673 different recordings: 644 in the `*.FTR` files and 29 in `MK3.ASG`. Each is one file in the library. Where several sound numbers
  play the same recording, the note names them all. The lesser versions are in a group of their own.
- For some sound numbers the files hold no recording. `COVERAGE.md` lists them.
- Fighters have voice tables at 0x71300, and stages their music at 0xc7d50. Names come from the code that plays a sound. Nobody has listened to them.

## Not known

- What the first copy of the animation tables (`Anitab0`) is for. It differs from the two that the export uses, which are equal.
- The speed of the logo film.
- The waits listed as guesses in `COVERAGE.md`.
- Whether colours, speed and layout look the same in the running game.
- The texts of stories and endings are left out.
