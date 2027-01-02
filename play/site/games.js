// What play.housetandem.com lists, in the order it appears (Pete, 2027-01-01): Tandem TV Party, Tandem Carnival, and
// the full games. This site starts games; housetandem.com tells about them. SandHands has its own front door, Carnival
// Wheel is out for now, and Advent of Strudel moved to usersfirst.com.
//
// url     where the game starts
// handoff true when the game takes the hub's phone controllers (handoff.js): the TV opens it with the room in the
//         fragment and the game sends each phone its page. 'stay' (none now): the game takes the room, and the phones
//         stay on the hub's phone page. dice, roulette and coins are one phone per TV player: the first phone goes to
//         the game, the others stay. 'always': Tandem TV Party, which takes every phone, and gets the room even
//         before one is here, so that the phones it has by the end can all come back. Otherwise phones are told to follow the TV, where the game connects its own.
// qr      not a game to start here: a TV shows this address as a QR code, a phone just opens it
// soon    nothing to open yet
const PARTY_URL = 'https://party.housetandem.com/?src=play';
const party = (slug, name, glyph, blurb) => ({ id: `party-${slug}`, name: `Tandem ${name}`, label: name, kind: slug, url: `${PARTY_URL}&game=${slug}`, handoff: 'always', glyph, blurb });
const STEAM = 'https://store.steampowered.com/app/4482940/Tandemonium/?utm_source=housetandem&utm_medium=play_site&utm_campaign=';

export const PARTY = { id: 'party', name: 'Tandem TV Party', url: PARTY_URL, handoff: 'always', blurb: 'Scan once, play all four. 1 to 8 players.' };
export const PARTY_GAMES = [
  party('who', 'Who?', '🤖', 'Robots hide among your answers.'),
  party('know', 'Know Me?', '💞', 'Guess the order they picked.'),
  party('sketch', 'Sketch?', '🎨', 'Draw it. Make up the captions.'),
  party('duh', 'Duh?', '🤦', 'Trivia you should know.'),
];
export const WORKSHOP = {
  id: 'workshop', name: 'Workshop', url: 'https://workshop.housetandem.com/', blurb: 'Make your own lists and trivia.',
  qr: { url: 'https://workshop.housetandem.com/', title: 'Make your own in the Workshop', address: 'workshop.housetandem.com',
    text: 'Write lists for Know Me? and trivia for Duh? about your family, your friends or your team.' },
};

export const CARNIVAL = [
  { id: 'dice', name: '7, 11, Doubles', url: 'https://dice.housetandem.com/', handoff: true, hue: 18, glyph: '⚂', blurb: 'Shake your phone to throw the dice.' },
  { id: 'roulette', name: 'Roulette', url: 'https://roulette.housetandem.com/', handoff: true, hue: 350, glyph: '◎', blurb: 'Twist to spin, flick to launch. Play chips only.' },
  { id: 'coins', name: 'Carnival Dozer', url: 'https://coins.housetandem.com/', handoff: true, hue: 45, glyph: '◉', blurb: 'Flick to drop coins and topple the prize tower.' },
  { id: 'blade', name: 'Carnival Saber', url: 'https://lab.housetandem.com/overlay/blade', handoff: true, hue: 200, glyph: '⚔', blurb: 'Swing your phone as a blade. Co-op for up to 4.', note: 'Coming to Discord' },
];

export const FULL_GAMES = [
  { id: 'tandemonium', name: 'Tandemonium', url: `${STEAM}link`, blurb: 'Two geese, one wobbly tandem bike.', action: 'Wishlist on Steam', store: 'steam',
    qr: { url: `${STEAM}tv_qr`, title: 'Wishlist Tandemonium on Steam', address: '', text: 'Two Victorian geese, one wobbly tandem bike. Ride together on the couch or online.' } },
  { id: 'tsuki', name: 'Tandem Tsuki: Mochi Mash', blurb: 'Two geese, one mallet. Mind the hands.', soon: 'Coming soon' },
  { id: 'timber', name: 'Timber Tandem', blurb: 'One saw, two handles. Keep your temper.', soon: 'Coming later' },
];

/** Everything a press opens, in reading order. */
export const GAMES = [PARTY, ...PARTY_GAMES, WORKSHOP, ...CARNIVAL, ...FULL_GAMES.filter((g) => !g.soon)];
