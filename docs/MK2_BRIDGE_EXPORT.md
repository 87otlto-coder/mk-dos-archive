# MK2 bridge export

One command writes everything that can be decoded from the original MS-DOS Mortal Kombat II as ScummBucketBridge bundles
(`animbundle/1` and `soundbundle/1`): fighters, projectiles, fatality pictures, stages with every layer, screens, sounds and music.

```powershell
npm run export:mk2 -- --game "F:\Dev\MKEXT\FIXTURES\mk2\mk2" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk2-archive-2"
```

The songs are played with the General MIDI sound set of Windows (`gm.dls`); `--sound-set` takes another DLS file and `--no-music`
leaves the songs out. The game folder is only read. The command refuses a folder inside a Git checkout and replaces an older export
of its own only with `--replace`. `COVERAGE.md` in the output gives the numbers by picture file, the guessed waits by fighter and the
colours chosen by eye. The addresses belong to one MK2.EXE (SHA-256 `fa93afdc...`); any other file is refused.

| File | What it does |
|---|---|
| `headless/mk2-program.cjs`, `mk2-game.cjs` | unpacks MK2.EXE; reads pictures, colour tables, animation streams and layers |
| `headless/mk2-fighters.cjs`, `mk2-sprite-export.cjs` | the animation tables of the fighters, and the writing of moves, effects and single pictures |
| `headless/mk2-scenes.cjs` | moves that the program draws with two objects, such as a head that comes out of a mask |
| `headless/mk2-stages.cjs`, `mk2-stage-export.cjs` | builds a stage as the game draws it, and writes it as a scene |
| `headless/mk2-screens.cjs` | title, select screen, versus, battle plan, biographies, story, endings, company signs |
| `headless/mk2-sounds.cjs`, `mk2-music.cjs`, `dls-synth.cjs` | sound files, the song format, and a small synthesizer |
| `headless/mk2-leftover.cjs`, `mk2-mk1-pictures.json` | picture data that MK2.EXE does not use, and the recorded facts about the pictures of MK1 in it |
| `headless/mk2-library.json`, `mk2-sound-names.json` | our choices: English names, families, colours; the waits read from the program; and what each sound is, with how sure that is |

It shares the picture, move, stage and bundle code with the MK1 export (`mk1-*.cjs`, `bundle-writer.cjs`). MK1's output is unchanged.

## Groups, moves and player 2

The facts have the same form as in the MK1 export (`docs/MK1_BRIDGE_EXPORT.md`), and each has its own label.

- **Groups.** One for every fighter with everything that belongs to it, then the stages, the stage people, effects and screens, then the sounds
  by kind. Sounds that are not identified keep a number and come after the named ones. `mk2:<fighter>-fragments` holds pictures and
  sequences that no move of the fighter uses, and stands last in the group.
- **Moves.** Family, start and end state, how it plays, the bundle that usually follows, and one first move per family. The walk and the rest
  pose are marked. Families, states and follow-ups are our reading (estimated).
- **Landings.** A flip and an attack in the air end in the air. The program then plays the second part of the jump (`0x204e2`, `0x40c0c`), so
  that part is a bundle of its own (`<fighter>.006-2`) and is what follows them. A flip lasts the 40 ticks that follow from speed and gravity.
- **Events.** `events` in the library are sounds and projectiles that the routine of a move starts, beside the ones inside the streams. That they happen is
  read from the program. Their time follows from the waits (`time_status: estimated`). A sound that depends on a hit is left out, so some moves
  have none. Cries depend on the voice: first player, second player, Liu Kang, or the women (`0x2f6bf`). Where the program picks one of several, the first one is named.
- **Player 2.** When both players pick the same fighter, the second one gets other colours. Twelve fighters have such a second table (`0x6c1fc`); for Kintaro, Shao
  Kahn, Smoke, Noob Saibot and Jade both tables are the same. Victims have second tables too: every other entry of `0x52014` for torn bodies (chosen at `0x22a49`), and
  `0x6dbd8` for the stolen soul (chosen at `0x45fe1`). Each set is an asset of its own, `mk2:<fighter>-p2`, right behind the first, with
  the same moves, follow-ups and facts, so nothing has to know about colours to use it. `extra.colour_variant` names the asset it belongs to. Pieces that look the same
  for both players, such as projectiles, are written once. Fighters that Shang Tsung changes into keep their first colours. No count includes these bundles; the
  summary lists them under `player_2_colours`. Loose pictures that no move and no table uses are written in the first colours only.
- **Places.** Every stage has the two starting places of the program (camera + 83 and + 236 pixels) and the floor line. Five stages also come without their people:
  the Tower, the Living Forest, The Pit II, the Portal and Kahn's Arena. The people are assets of their own with their place and drawing order.

## What is proven

Run on the original files on 2026-12-24 and 2026-12-26. Contact sheets of every fighter with every move, of every effect family, stage and screen were looked at.

- **Pictures.** The program lists 4,211 sprites, and all are in at least one asset. With tiles, floors, company signs and unlisted
  data that makes all 15,020,760 bytes in the picture files.
- **Left over from MK1.** `FONTS.GRA` and `CAVE.GRA` are byte for byte `FONTS.GRA` and `FU7HDRS.GRA` of MK1. MK2.EXE does not point at the first 103,840 bytes of one and the first 120 of
  the other: 45 pictures (Liu Kang's fireball, Scorpion's fire, a burning skeleton, falls of the fighters) and 6 one-row pictures of moving statue eyes. Names, sizes and colours were read from
  MK1.EXE and recorded, so this export does not need MK1. They are also in the MK1 library and are not counted as pictures of MK2.
- **`MONKS.GRA`** (2,432 bytes) holds 14 empty pictures in the sizes of the hooded monks of The Portal, without one visible pixel. The program never names the file.
- **Animation streams.** The words 0 to 9 are commands (end, jump, flip, move, picture without a wait, call, sound, test for a
  fighter, upside down); anything else is a picture or a list of pieces. After an end mark a stream goes on with its next part.
  Behind a loop lies the ending of a move or the burst of a projectile (the helper at `0x116f6` goes there).
- **Stages.** A record (list at `0x65bec`) holds sky colour, floor line, camera, scroll speeds, drawing order and layers. Every layer
  has one of eight cameras. Some floors are one raw picture whose rows scroll at different speeds; a shifted row goes on with the row
  that follows it in the file, because the program copies each row in one go (`0x13d72`).
- **Whose moves.** The animation tables of Smoke, Noob Saibot, Jade and others also point at pictures of moves they never do. A slot is left out
  (`"unused"` in the library) when no code starts it for that fighter. Example: the program has one list of first finishing moves (`0x6dec0`), and only
  Scorpion's entry leads to the routine that takes the mask off and shows the skull (`0x441a3`); Smoke and Noob Saibot cannot reach it.
- **Screens** have the same kind of record. Pictures of the select screen stand where the list at `0x6bfd0` says. Portraits
  and ending pictures come from lists too and have exactly the size of their gap. `PROBE` and `ACCLAIM` use MK1's picture format.
- **Sounds.** 32-byte header (size of the header, length, rate at byte 16), then signed 8-bit samples. In all 312 files the wave is
  smoother read as signed than as unsigned. The program numbers them at `0x803be` (effects) and `0x644eb` (voices).
- **Songs.** 33 songs, each in five versions for five sound cards. All 165 files read to the last byte. A song is ticks per beat, beats
  a minute, and tracks of (delay, command): a byte below 0x80 is a note with its loudness, `90` and `99` end notes, `80` to `8f` choose the channel, `92`
  the instrument, `93` the tempo, `95` bend, `96` volume, `9b` pan, `9d` a controller, `9c` marks the start of a loop, `98` its end, `91` the end of a track.

## What is estimated

- **Timing.** Waits read from the program were not compared with a running game. Where none was found, 4 ticks is a guess.
- **Colours chosen by looking at the result:** babies, friendships, flying arms and some effects with the common table. Each bundle says so.
- **Music that can be heard is our own rendering**, not a recording: the General MIDI version of the notes, played by our synthesizer without reverb
  and chorus. The untouched files of all five versions and a standard MIDI file are in each music folder.
- **Names.** MK2.EXE holds no developer names. All names are our reading of pictures, code and file names. Sounds were not listened to.
  A sound is named after the moment the program plays it. 207 are proven that way and 102 estimated; the other 3 (`OHMAW`, `SKB1L`, `SKB2L`) have no name.
  `STAB1` and `LILSTAB1` are the same recording under two numbers: the program plays the first when Scorpion's spear hits (`0x16583`) and the second for Baraka's blades (`0x28eae`).
- **The sides of a whole stage.** The picture is as wide as the camera can go. Far layers scroll more slowly and end inside that width, so
  they are carried on with mirrored copies of themselves. The game never shows that part; such pictures are labelled `arrangement: authored`,
  and every layer as it is in the game is a picture of its own. The Dead Pool and the Tower need nothing.
- **The company animation** is shown in file order with a guessed wait.

## What is unknown

- Sounds that are played only when a blow lands, and the sounds of slides, are not in the events of the moves.
- What the 38 sound files that the program does not list were for. Most have a name now, but only from the file name.
- When exactly the program writes which words on its screens; they are left out.
