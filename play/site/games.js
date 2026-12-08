// The games the hub lists, in the order they appear. Tandemonium and SandHands are left out
// on purpose (Pete, 2026-12-07): they have their own front doors. Carnival Wheel and Timber Tandem are out for now.
//
// url     where the game starts today
// blurb   one line, from the game's own page description where it has one
// plays   how you play it; shown as small labels on the tile
// handoff true when the game takes the hub's phone controllers (handoff.js): the TV opens
//         it with the room in the fragment and the game sends each phone its page.
//         'stay': the game takes the room, and the phones stay on the hub's phone page
//         (their D-pad moves the game's focus; Back at the top returns to the hub).
//         dice, roulette and coins are one phone per TV player: the first phone goes to the
//         game, the others stay on the hub's phone page.
//         Otherwise phones are told to follow the TV, where the game connects its own.
export const GAMES = [
  {
    id: 'dice',
    name: '7, 11, Doubles',
    url: 'https://dice.housetandem.com/',
    handoff: true,
    blurb: 'Shake your phone and throw 3D dice with friends.',
    plays: ['Phone as controller', 'Discord'],
    hue: 18,
    glyph: '⚂',
  },
  {
    id: 'roulette',
    name: 'Roulette',
    url: 'https://roulette.housetandem.com/',
    handoff: true,
    blurb: 'Twist your phone to spin a 3D wheel, flick to launch the ball. Play chips only.',
    plays: ['Phone as controller', 'Discord'],
    hue: 350,
    glyph: '◎',
  },
  {
    id: 'coins',
    name: 'Carnival Dozer',
    url: 'https://coins.housetandem.com/',
    handoff: true,
    blurb: 'Flick your phone to drop coins, shake the shelf together to topple the prize tower.',
    plays: ['Phone as controller', 'Discord'],
    hue: 45,
    glyph: '◉',
  },
  {
    id: 'blade',
    name: 'Energy Blade',
    url: 'https://lab.housetandem.com/overlay/blade',
    handoff: true,
    blurb: 'Swing a gyro controller or your phone as a blade. Co-op for up to 4.',
    plays: ['Phone as controller', 'Gamepad', 'Up to 4'],
    hue: 200,
    glyph: '⚔',
  },
  {
    id: 'strudel',
    name: 'Advent of Strudel',
    url: 'https://lab.housetandem.com/strudel/',
    handoff: 'stay',
    blurb: 'Twenty-five music puzzles written in code, and a fiftieth star.',
    plays: ['Keyboard', 'Phone as controller'],
    hue: 230,
    glyph: '♪',
  },
];
