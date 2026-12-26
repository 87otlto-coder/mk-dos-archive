# Mortal Kombat 3 (DOS) research notes

How the export works, all formats and addresses: [MK3_BRIDGE_EXPORT.md](../MK3_BRIDGE_EXPORT.md).

## Status

- Run on the original files on 2026-12-24: all packed pictures, animation tables, records, sounds and music tracks are decoded.
- Colours, picture order, stage layout and most waits are read from the program. Nothing was compared with a running game.

## Files

- `MK3.EXE` (1,496,497 bytes) is an MZ file with the DOS4GW loader and a 32-bit LE program at 0x290A4. The older note that its form was
  "under investigation" is out of date.
- `DATA.MK3`: 633 records. The first is an IFF `FORM`, which is what the detection looks for, but the file as a whole is not one IFF file.
- 17 `*.FTR` files start with `MFIL`: `BLADE`, `INDIAN`, `JAX`, `KAHN`, `KANG`, `KANO`, `LAO`, `LIA`, `MISC`, `MOTARO`, `ROBO`, `SHANG`, `SHEEVA`,
  `STANCES`, `SWAT`, `TURK`, `TUSK`. `TURK` is Sub-Zero, `TUSK` Kabal, `SWAT` Stryker, `INDIAN` Nightwolf, `LIA` Sindel, `BLADE` Sonya. `ROBO` holds Sektor, Cyrax and Smoke.
- `MK3.ASG`: 29 WAV files for the stages.
- `IMAGE/MK3.cue` with `Track02.ogg` to `Track47.ogg`: 46 music tracks. They come from the GOG release and are not needed to detect the game.

## Detection

- High confidence needs `MK3.EXE`, `DATA.MK3` (`FORM`) and several `.FTR` files (`MFIL`).
- The program alone gives medium confidence.
