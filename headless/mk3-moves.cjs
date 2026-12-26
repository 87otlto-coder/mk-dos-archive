'use strict';
/**
 * What ScummBucket needs to list and place the fighters of MK3: a family for each move, the walk and the rest pose, and where the
 * fighters stand when a round starts. The families have the same names as in MK2. They are our reading, not a rule of the game.
 */
const { SCALE_X, SCALE_Y } = require('./mk3-animations.cjs');

const FAMILIES = ['Stand and move', 'Punches', 'Kicks', 'Block and throw', 'Special moves', 'Getting hit', 'Thrown and held', 'Win and fatality'];
const SLOTS = [[0, 1, 2, 3, 4, 5, 22, 26, 27, 33, 34, 62], [8, 11, 14, 15, 16, 24], [9, 10, 17, 18, 19, 20, 21, 23, 25], [6, 12, 35], [36, 55, 72], [7, 28, 29, 30, 31, 32, 37, 57, 63], [56, 58, 66], [13, 64, 65, 67, 68, 69, 70, 71, 73, 74, 75, 76, 77, 78, 79]];
const ENDS = /^(Fatality|Animality|Friendship|Babality|Victory|Ending|Stance of the select screen)/;

/** The family of a move, by the word in the library, then its title, then its number. */
function familyOf(slot, title, own) {
  if (own) { if (!FAMILIES.includes(own)) throw new Error(`no family is called ${own}`); return own; }
  if (ENDS.test(title)) return FAMILIES[7];
  if (slot >= 38 && slot <= 54) return FAMILIES[6];
  const n = SLOTS.findIndex(s => s.includes(slot));
  return FAMILIES[n < 0 ? 4 : n];
}
/** The facts about one move for the list of animations. */
const moveFacts = ({ slot, title, own, loops, rest = slot, facts }) => {
  const family = familyOf(slot, title, own), action = { 0: 'idle', 1: 'walk' }[rest];
  return { family, order: FAMILIES.indexOf(family), playback: loops ? 'loop' : 'once', ...(action ? { action } : {}), ...facts?.move, status: { family: 'estimated', playback: loops ? 'proven' : 'estimated', states: 'unknown', ...facts?.status }, basis: 'our reading of the pictures and of the code that starts the move; not a rule of the game' };
};

/** Distance from the object position of a fighter down to the ground, in screen pixels (words at 0x4b443, used at 0x4b3ed). */
const HEIGHTS = 0x4b443, STAGE_RECORDS = 0xd1c60;
const groundOf = (game, fighter) => Math.round(game.u16(HEIGHTS + 2 * fighter) * SCALE_Y);

/** Where both fighters stand at the start of a round, in the picture of a stage whose left edge is `left` pixels right of the start view. */
const START_EDGE = 0x60, WORLD_WIDTH = 0x18f;
function fighterPlaces(game, stage, left = 0) {
  const at = game.u32(STAGE_RECORDS + 4 * stage), y = Math.round((game.u16(at + 2) + game.u16(at + 4)) * SCALE_Y);
  const basis = `read from the program: the routine at 0x4aba6 puts the fighters ${START_EDGE} units from the sides of the view, and the ground line comes from the stage record at 0x${at.toString(16)}`;
  return [['Player 1', START_EDGE, 'right'], ['Player 2', WORLD_WIDTH - START_EDGE, 'left']].map(([who, x, facing]) => ({ who, position: [Math.round(x * SCALE_X) - left, y], facing, status: 'proven', basis }));
}
module.exports = { FAMILIES, familyOf, moveFacts, groundOf, fighterPlaces };
