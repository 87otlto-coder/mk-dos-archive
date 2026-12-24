# MK2 bridge export

One command writes everything that can be decoded from the original MS-DOS Mortal Kombat II as ScummBucketBridge bundles
(`animbundle/1` and `soundbundle/1`): fighters, projectiles, fatality pictures, stages with every layer, screens, sounds and music.

```powershell
npm run export:mk2 -- --game "F:\Dev\MKEXT\FIXTURES\mk2\mk2" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk2-archive"
```

The songs are played with the General MIDI sound set of Windows (`gm.dls`); `--sound-set` takes another DLS file and `--no-music`
leaves the songs out. The game folder is only read. The command refuses a folder inside a Git checkout and replaces an older export
of its own only with `--replace`. `COVERAGE.md` in the output gives the numbers by picture file, the guessed waits by fighter and the
colours chosen by eye. The addresses belong to one MK2.EXE (SHA-256 `fa93afdc...`); any other file is refused.

| File | What it does |
|---|---|
| `headless/mk2-program.cjs`, `mk2-game.cjs` | unpacks MK2.EXE; reads pictures, colour tables, animation streams and layers |
| `headless/mk2-fighters.cjs`, `mk2-sprite-export.cjs` | the animation tables of the fighters, and the writing of moves, effects and single pictures |
| `headless/mk2-stages.cjs`, `mk2-stage-export.cjs` | builds a stage as the game draws it, and writes it as a scene |
| `headless/mk2-screens.cjs` | title, select screen, versus, battle plan, biographies, story, endings, company signs |
| `headless/mk2-sounds.cjs`, `mk2-music.cjs`, `dls-synth.cjs` | sound files, the song format, and a small synthesizer |
| `headless/mk2-leftover.cjs` | picture data that no list of the program names |
| `headless/mk2-library.json`, `mk2-sound-names.json` | our choices: English names, families, colours; and the waits read from the program |

It shares the picture, move, stage and bundle code with the MK1 export (`mk1-*.cjs`, `bundle-writer.cjs`). MK1's output is unchanged.

## What is proven

Run on the original files on 2026-12-24. Contact sheets of every fighter with every move, of every effect family, stage and screen were looked at.

- **Pictures.** The program lists 4,211 sprites, and all are in at least one asset. With tiles, floors, company signs and unlisted
  data that makes all but 2,552 of the 15,020,760 bytes in the picture files.
- **Animation streams.** The words 0 to 9 are commands (end, jump, flip, move, picture without a wait, call, sound, test for a
  fighter, upside down); anything else is a picture or a list of pieces. After an end mark a stream goes on with its next part.
  Behind a loop lies the ending of a move or the burst of a projectile (the helper at `0x116f6` goes there).
- **Stages.** A record (list at `0x65bec`) holds sky colour, floor line, camera, scroll speeds, drawing order and layers. Every layer
  has one of eight cameras. Some floors are one raw picture whose rows scroll at different speeds.
- **Screens** have the same kind of record. Pictures of the select screen stand where the list at `0x6bfd0` says. Portraits
  and ending pictures come from lists too and have exactly the size of their gap. `PROBE` and `ACCLAIM` use MK1's picture format.
- **Sounds.** 32-byte header (size of the header, length, rate at byte 16), then signed 8-bit samples. In all 312 files the wave is
  smoother read as signed than as unsigned. The program numbers them at `0x803be` (effects) and `0x644eb` (voices).
- **Songs.** 33 songs, each in five versions for five sound cards. All 165 files read to the last byte. A song is ticks per beat, beats
  a minute, and tracks of (delay, command): a byte below 0x80 is a note with its loudness, `90` and `99` end notes, `80` to `8f` choose the channel, `92`
  the instrument, `93` the tempo, `95` pan, `96` volume, `9b` bend, `9d` a controller, `9c` marks the start of a loop, `98` its end, `91` the end of a track.

## What is estimated

- **Timing.** Waits read from the program were not compared with a running game. Where none was found, 4 ticks is a guess.
- **Colours chosen by looking at the result:** babies, friendships, flying arms, the lifted poses, some effects with the common table, and
  the torn bodies of Smoke, Noob Saibot and Jade. Each bundle says so.
- **Music that can be heard is our own rendering**, not a recording: the General MIDI version of the notes, played by our synthesizer without reverb
  and chorus. The untouched files of all five versions and a standard MIDI file are in each music folder.
- **Names.** MK2.EXE holds no developer names. All names are our reading of pictures, code and file names. Sounds were not listened to.
- **The company animation** is shown in file order with a guessed wait.
- **Sizes of the unlisted pictures** at the start of `FONTS.GRA` were worked out from their rows.

## What is unknown

- `MONKS.GRA` (2,432 bytes): not named by the program, not a picture file we know. 120 bytes at the start of `CAVE.GRA`.
- The colours of the 43 unlisted pictures; they are shown as greys.
- What 38 sound files that the program does not list were for.
- When exactly the program writes which words on its screens; they are left out.
