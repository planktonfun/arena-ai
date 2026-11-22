// ============================================================
// items.js — item database, weapons, combine recipes
// RE2-flavoured: medallions, themed keys, herbs, gunpowder, film.
// ============================================================

const svg = (body, w = 32) =>
  `data:image/svg+xml;utf8,` +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}" viewBox="0 0 32 32" shape-rendering="crispEdges">${body}</svg>`);

const ICONS = {
  handgun: svg(`<path d="M4 12h16v3h-3v3h-4v-3H8v5H5z" fill="#a8b0ba"/><path d="M20 12h7v2h-7z" fill="#767e86"/><path d="M6 13h4v2H6z" fill="#3b4046"/>`),
  shotgun: svg(`<rect x="2" y="13" width="21" height="3" fill="#8a929b"/><rect x="2" y="16" width="15" height="2" fill="#6a4a2a"/><path d="M23 12h7v4h-7z" fill="#5a4022"/><rect x="5" y="18" width="4" height="4" fill="#3b4046"/>`),
  magnum: svg(`<rect x="2" y="12" width="18" height="4" fill="#c0c8d0"/><circle cx="12" cy="16" r="3" fill="#767e86"/><rect x="8" y="18" width="4" height="6" fill="#4a3020"/><rect x="19" y="12" width="9" height="2" fill="#8a929b"/>`),
  bowgun: svg(`<path d="M4 16h20v2H4z" fill="#5a4a34"/><path d="M6 10c8 0 12 3 14 6-2 3-6 6-14 6" stroke="#7a6a4a" stroke-width="2" fill="none"/><rect x="14" y="14" width="12" height="1.6" fill="#c8c0a8"/>`),
  spark: svg(`<rect x="3" y="13" width="17" height="4" fill="#6a7078"/><circle cx="9" cy="15" r="3" fill="#3a4046"/><path d="M20 13l7 3-7 3z" fill="#e8d060"/>`),
  bullets: svg(`<rect x="6" y="9" width="4" height="14" fill="#c8a03a"/><path d="M6 9h4l-2-3z" fill="#e0c070"/><rect x="12" y="9" width="4" height="14" fill="#c8a03a"/><path d="M12 9h4l-2-3z" fill="#e0c070"/><rect x="18" y="9" width="4" height="14" fill="#c8a03a"/><path d="M18 9h4l-2-3z" fill="#e0c070"/>`),
  shells: svg(`<rect x="6" y="9" width="6" height="15" fill="#a02a1a"/><rect x="6" y="18" width="6" height="6" fill="#c8b060"/><rect x="14" y="9" width="6" height="15" fill="#a02a1a"/><rect x="14" y="18" width="6" height="6" fill="#c8b060"/><rect x="22" y="9" width="6" height="15" fill="#a02a1a"/><rect x="22" y="18" width="6" height="6" fill="#c8b060"/>`),
  bolts: svg(`<rect x="8" y="8" width="2" height="17" fill="#c8b878"/><path d="M8 8h2l-1-3z" fill="#e0d0a0"/><rect x="14" y="8" width="2" height="17" fill="#c8b878"/><path d="M14 8h2l-1-3z" fill="#e0d0a0"/><rect x="20" y="8" width="2" height="17" fill="#c8b878"/><path d="M20 8h2l-1-3z" fill="#e0d0a0"/>`),
  herb_g: svg(`<path d="M16 26V13" stroke="#3a7a30" stroke-width="2"/><path d="M16 15c-6 0-9-4-9-8 5 0 9 3 9 8z" fill="#4ea03c"/><path d="M16 19c6 0 9-4 9-8-5 0-9 3-9 8z" fill="#66c050"/><rect x="10" y="25" width="12" height="3" fill="#2a4a24"/>`),
  herb_r: svg(`<path d="M16 26V13" stroke="#7a2a20" stroke-width="2"/><path d="M16 15c-6 0-9-4-9-8 5 0 9 3 9 8z" fill="#b0342a"/><path d="M16 19c6 0 9-4 9-8-5 0-9 3-9 8z" fill="#d04838"/><rect x="10" y="25" width="12" height="3" fill="#4a1a12"/>`),
  herb_b: svg(`<path d="M16 26V13" stroke="#20306a" stroke-width="2"/><path d="M16 15c-6 0-9-4-9-8 5 0 9 3 9 8z" fill="#3450a0"/><path d="M16 19c6 0 9-4 9-8-5 0-9 3-9 8z" fill="#4a70d0"/><rect x="10" y="25" width="12" height="3" fill="#18224a"/>`),
  powder: svg(`<path d="M10 12h12v14H10z" fill="#7a6a4a"/><path d="M10 12l3-4h6l3 4z" fill="#9a8a62"/><rect x="12" y="17" width="8" height="6" fill="#c8b070"/><rect x="13" y="18" width="6" height="4" fill="#5a4a2a"/>`),
  ribbon: svg(`<rect x="9" y="10" width="14" height="12" fill="#2a2a30"/><circle cx="16" cy="16" r="4" fill="#101014"/><circle cx="16" cy="16" r="1.6" fill="#3a3a44"/><circle cx="16" cy="16" r="4.6" fill="none" stroke="#8a1a1a" stroke-width="1.2"/>`),
  key: svg(`<circle cx="11" cy="12" r="5" fill="none" stroke="#c8a03a" stroke-width="3"/><rect x="14" y="14" width="12" height="3" fill="#c8a03a" transform="rotate(30 14 14)"/><rect x="22" y="18" width="3" height="5" fill="#c8a03a" transform="rotate(30 22 18)"/>`),
  medallion: svg(`<circle cx="16" cy="16" r="11" fill="#c8a03a"/><circle cx="16" cy="16" r="8" fill="#8a6a22"/><circle cx="16" cy="16" r="6" fill="#c8a03a"/><path d="M16 10l2 4h-4z" fill="#6a4a14"/>`),
  part: svg(`<path d="M8 20l4-8h8l4 8z" fill="#7a828a"/><circle cx="16" cy="16" r="3" fill="#3a4046"/><rect x="6" y="21" width="20" height="3" fill="#5a626a"/>`),
  spray: svg(`<rect x="11" y="12" width="10" height="15" rx="2" fill="#c8c8d0"/><rect x="14" y="8" width="4" height="5" fill="#8a8a92"/><rect x="12" y="16" width="8" height="6" fill="#2a7a3a"/><rect x="18" y="6" width="4" height="2" fill="#8a8a92"/>`),
  file: svg(`<path d="M9 6h10l4 4v16H9z" fill="#cfc7b0"/><path d="M19 6v4h4" fill="#a8a08a"/><rect x="12" y="14" width="8" height="1.6" fill="#5a5548"/><rect x="12" y="18" width="8" height="1.6" fill="#5a5548"/>`),
  film: svg(`<rect x="6" y="9" width="20" height="14" fill="#22242a"/><rect x="8" y="11" width="16" height="10" fill="#3a4048"/><rect x="8" y="9" width="2" height="2" fill="#c8c0a8"/><rect x="14" y="9" width="2" height="2" fill="#c8c0a8"/><rect x="20" y="9" width="2" height="2" fill="#c8c0a8"/>`),
  fuse: svg(`<rect x="10" y="8" width="12" height="16" rx="2" fill="#b8442a"/><rect x="12" y="12" width="8" height="8" fill="#e8c060"/><rect x="14" y="23" width="4" height="4" fill="#8a8a92"/>`),
  cord: svg(`<path d="M8 10c8 0 8 12 16 12" stroke="#3a3a42" stroke-width="3" fill="none"/><circle cx="8" cy="10" r="3" fill="#c8a03a"/><circle cx="24" cy="22" r="3" fill="#8a8a92"/>`),
  vaccine: svg(`<rect x="11" y="8" width="10" height="16" rx="2" fill="#d8e8f0"/><rect x="12" y="15" width="8" height="8" fill="#4aa0d8"/><rect x="14" y="5" width="4" height="3" fill="#8a8a92"/><rect x="12" y="10" width="8" height="2" fill="#a8b8c0"/>`),
};

/**
 * category: weapon | ammo | herb | powder | key | medallion | save | file | part | quest
 */
export const ITEMS = {
  /* ----- weapons ----- */
  weapon_knife: { kind: 'weapon_knife', name: 'COMBAT KNIFE', category: 'weapon', weapon: 'knife', stack: 1, icon: ICONS.handgun, desc: 'Standard issue. Never runs out. Aim, then FIRE for a slash.' },
  weapon_handgun: { kind: 'weapon_handgun', name: 'SERVICE PISTOL', category: 'weapon', weapon: 'handgun', stack: 1, icon: ICONS.handgun, desc: 'County-issue 9mm. Reliable, unremarkable. Aim for the head.' },
  weapon_shotgun: { kind: 'weapon_shotgun', name: 'PUMP SHOTGUN', category: 'weapon', weapon: 'shotgun', stack: 1, icon: ICONS.shotgun, desc: 'Det. Marsh\'s 12 gauge. Wide spread; puts shamblers down and gives you room.' },
  weapon_magnum: { kind: 'weapon_magnum', name: '.44 MAGNUM', category: 'weapon', weapon: 'magnum', stack: 1, icon: ICONS.magnum, desc: 'Assembled from the armory frame and the detective\'s barrel. Devastating.' },
  weapon_bowgun: { kind: 'weapon_bowgun', name: 'BOWGUN', category: 'weapon', weapon: 'bowgun', stack: 1, icon: ICONS.bowgun, desc: 'Silent. Does not attract the building. Slow to reload.' },
  weapon_spark: { kind: 'weapon_spark', name: 'SPARK SHOT', category: 'weapon', weapon: 'sparkshot', stack: 1, icon: ICONS.spark, desc: 'Improvised capacitor weapon. Stuns and arcs between targets.' },

  /* ----- ammo ----- */
  handgun_ammo: { kind: 'handgun_ammo', name: 'HANDGUN AMMO', category: 'ammo', ammoType: 'handgun', amount: 15, stack: 99, icon: ICONS.bullets, desc: '9x19mm rounds. 15 per box.' },
  handgun_enh: { kind: 'handgun_enh', name: 'ENHANCED AMMO', category: 'ammo', ammoType: 'handgun_enh', amount: 12, stack: 99, icon: ICONS.bullets, desc: 'High-pressure handgun rounds. Harder hits.' },
  shotgun_shells: { kind: 'shotgun_shells', name: 'SHOTGUN SHELLS', category: 'ammo', ammoType: 'shotgun', amount: 8, stack: 99, icon: ICONS.shells, desc: '12 gauge buckshot. 8 shells.' },
  magnum_ammo: { kind: 'magnum_ammo', name: 'MAGNUM ROUNDS', category: 'ammo', ammoType: 'magnum', amount: 6, stack: 99, icon: ICONS.bullets, desc: '.44 magnum. Rare and final.' },
  bow_bolts: { kind: 'bow_bolts', name: 'BOWGUN BOLTS', category: 'ammo', ammoType: 'bolt', amount: 10, stack: 99, icon: ICONS.bolts, desc: 'Silent steel bolts. 10 per pack.' },
  spark_ammo: { kind: 'spark_ammo', name: 'SPARK CARTRIDGE', category: 'ammo', ammoType: 'spark', amount: 8, stack: 99, icon: ICONS.spark, desc: 'Charged cartridges for the Spark Shot.' },

  /* ----- herbs ----- */
  green_herb: { kind: 'green_herb', name: 'GREEN HERB', category: 'herb', heals: 42, stack: 9, icon: ICONS.herb_g, desc: 'Restores some health. Combine with RED for a full heal.' },
  red_herb: { kind: 'red_herb', name: 'RED HERB', category: 'herb', heals: 0, stack: 9, icon: ICONS.herb_r, desc: 'Medicinal multiplier. Useless alone.' },
  blue_herb: { kind: 'blue_herb', name: 'BLUE HERB', category: 'herb', heals: 8, cures: true, stack: 9, icon: ICONS.herb_b, desc: 'Clears poison. Combine with GREEN to heal and cure.' },
  first_aid: { kind: 'first_aid', name: 'FIRST AID SPRAY', category: 'herb', heals: 999, stack: 3, icon: ICONS.spray, desc: 'Fully restores health.' },

  /* ----- gunpowder ----- */
  gunpowder: { kind: 'gunpowder', name: 'GUNPOWDER', category: 'powder', stack: 9, icon: ICONS.powder, desc: 'Reloading stock. Combine two for handgun ammo, three for shells.' },
  gunpowder_large: { kind: 'gunpowder_large', name: 'LARGE GUNPOWDER', category: 'powder', stack: 9, icon: ICONS.powder, desc: 'Magnum-grade compound. Combine for heavy rounds.' },

  /* ----- keys ----- */
  spade_key: { kind: 'spade_key', name: 'SPADE KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Brass key stamped with a spade. Opens the 2F library.' },
  diamond_key: { kind: 'diamond_key', name: 'DIAMOND KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Brass key stamped with a diamond. Opens the sub-level lab.' },
  club_key: { kind: 'club_key', name: 'CLUB KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Brass key stamped with a club. Opens the Operations room.' },
  heart_key: { kind: 'heart_key', name: 'HEART KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Found in a S.T.A.R.S. locker. Opens the east wing cells.' },
  keycard: { kind: 'keycard', name: 'LAB KEYCARD', category: 'key', stack: 1, icon: ICONS.file, desc: 'Level-3 clearance. Opens the final door.' },

  /* ----- medallions (the main hall puzzle) ----- */
  lion_medallion: { kind: 'lion_medallion', name: 'LION MEDALLION', category: 'medallion', stack: 1, icon: ICONS.medallion, desc: 'Heavy bronze. A lion, jaws open. Fits the hall pedestal.' },
  unicorn_medallion: { kind: 'unicorn_medallion', name: 'UNICORN MEDALLION', category: 'medallion', stack: 1, icon: ICONS.medallion, desc: 'Heavy bronze. A rearing unicorn. Fits the hall pedestal.' },
  maiden_medallion: { kind: 'maiden_medallion', name: 'MAIDEN MEDALLION', category: 'medallion', stack: 1, icon: ICONS.medallion, desc: 'Heavy bronze. A veiled figure. Fits the hall pedestal.' },

  /* ----- quest / mix parts ----- */
  magnum_part_a: { kind: 'magnum_part_a', name: 'MAGNUM PART A', category: 'part', stack: 1, icon: ICONS.part, desc: 'Frame and cylinder, from the Dispatch armory cage. Combine with PART B.' },
  magnum_part_b: { kind: 'magnum_part_b', name: 'MAGNUM PART B', category: 'part', stack: 1, icon: ICONS.part, desc: 'Barrel assembly, from the Detective Bureau. Combine with PART A.' },
  fuse: { kind: 'fuse', name: 'MAIN FUSE', category: 'quest', stack: 1, icon: ICONS.fuse, desc: 'The motor pool generator\'s main fuse. Marsh locked it away so nobody could power the cell block.' },
  cord: { kind: 'cord', name: 'EXTENSION CORD', category: 'quest', stack: 1, icon: ICONS.cord, desc: 'Long industrial cord. Powers the parking elevator.' },
  hook: { kind: 'hook', name: 'LIFTING HOOK', category: 'quest', stack: 1, icon: ICONS.cord, desc: 'Heavy hook and chain. Can force the sealed parking shutter.' },
  vaccine: { kind: 'vaccine', name: 'G-VACCINE', category: 'quest', stack: 1, icon: ICONS.vaccine, desc: 'The sample the whole night was about. Getting out with it is the point.' },
  film_unused: { kind: 'film_unused', name: 'ROLL OF FILM', category: 'quest', stack: 1, icon: ICONS.film, desc: 'Undeveloped film. Worth developing in the dark room.' },

  /* ----- save / files ----- */
  /* ---- Hollow Creek: Sheriff's Office ---- */
  records_key: { kind: 'records_key', name: 'RECORDS KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Brass key on a paper tag: RECORDS ROOM, west hall.' },
  dispatch_key: { kind: 'dispatch_key', name: 'DISPATCH KEY', category: 'key', stack: 1, icon: ICONS.key, desc: 'Steel key on a red fob: DISPATCH, west hall.' },
  me_keycard: { kind: 'me_keycard', name: 'M.E. KEYCARD', category: 'key', stack: 1, icon: ICONS.file, desc: 'Dr. June Okafor, County Medical Examiner. Opens the B2 office from the motor pool. Needs power.' },
  jerry_can: { kind: 'jerry_can', name: 'JERRY CAN', category: 'quest', stack: 1, icon: ICONS.part, desc: 'Five gallons of diesel. Enough to run the generator until dawn.' },
  sample_case: { kind: 'sample_case', name: 'SAMPLE CASE', category: 'quest', stack: 1, icon: ICONS.vaccine, desc: 'Dr. Okafor\'s sealed tissue samples. Proof of what Kessler put in the water.' },
  file_shiftlog: { kind: 'file_shiftlog', name: 'NIGHT SHIFT LOG', category: 'file', stack: 1, icon: ICONS.file, desc: '"21:04 Sheriff Brandt and 3 units to the Kessler plant: sick workers. 22:41 Brandt back ALONE, arm burned, won\'t talk. Marsh put him in cell 4. 23:30 power out."' },
  file_roster: { kind: 'file_roster', name: 'PERSONNEL ROSTER', category: 'file', stack: 1, icon: ICONS.file, desc: '"Det. Gil Marsh, badge 417. (Note: Marsh uses his badge number for EVERYTHING, locker included. Tell him to change it.)"' },
  file_kessler: { kind: 'file_kessler', name: 'KESSLER COMPLAINT FILE', category: 'file', stack: 1, icon: ICONS.file, desc: '"Three wells by the Millrace tested positive for HC-7 runoff. Kessler Agrochemical denies dumping. Dr. Okafor wants tissue from every body."' },
  file_board: { kind: 'file_board', name: 'CASE BOARD NOTES', category: 'file', stack: 1, icon: ICONS.file, desc: '"Every victim drank Millrace well water. Kessler tankers seen on Route 9 after midnight. Okafor says the growth in the lungs is ALIVE."' },
  file_dispatchlog: { kind: 'file_dispatchlog', name: 'DISPATCH LOG', category: 'file', stack: 1, icon: ICONS.file, desc: '"23:28 Marsh pulled the generator fuse and locked it in his own locker. No power, no electric locks: Brandt stays in cell 4. Fire panel still runs on battery."' },
  file_cellnote: { kind: 'file_cellnote', name: 'GUARD\'S NOTE', category: 'file', stack: 1, icon: ICONS.file, desc: '"The bars on 4 are bent OUTWARD. Dr. Okafor came up to look at him. Her keycard is on the floor by the cell. God help her."' },
  file_okafor: { kind: 'file_okafor', name: 'DR. OKAFOR\'S NOTES', category: 'file', stack: 1, icon: ICONS.file, desc: '"HC-7 is not a fungicide. It grows into the motor cortex. Hollis Brandt\'s arm is all growth now. If I don\'t make it: the storm culvert behind the north hatch runs to the rail yard."' },
  radio_notes: { kind: 'radio_notes', name: 'RADIO NOTES', category: 'file', stack: 1, icon: ICONS.file, desc: 'Your own scrawl: "Guard seals the creek at first light. Pickup at the Millrace rail yard, 5 A.M. Flood hatch override: 1-9-3-7."' },
  ink_ribbon: { kind: 'ink_ribbon', name: 'INK RIBBON', category: 'save', stack: 9, icon: ICONS.ribbon, desc: 'Required to record progress at a typewriter.' },
  file_report: { kind: 'file_report', name: 'R.P.D. SITUATION REPORT', category: 'file', stack: 1, icon: ICONS.file, desc: 'Dated four days ago: "The dead do not stay down. We are out of body bags."' },
  file_memo: { kind: 'file_memo', name: 'OPERATIONS MEMO', category: 'file', stack: 1, icon: ICONS.file, desc: '"Three medallions open the passage beneath the hall. One has gone missing from the evidence locker."' },
  file_diary: { kind: 'file_diary', name: 'LIBRARIAN DIARY', category: 'file', stack: 1, icon: ICONS.file, desc: '"Something in the stacks has no eyes but hears everything. Move slowly when the floor creaks."' },
  file_stars: { kind: 'file_stars', name: 'S.T.A.R.S. FIELD LOG', category: 'file', stack: 1, icon: ICONS.file, desc: '"We went into the forest. We were not the ones who came back out of it."' },
  file_lab: { kind: 'file_lab', name: 'SPECIMEN LOG', category: 'file', stack: 1, icon: ICONS.file, desc: '"Colony organism G is stable at 4°C. Do not expose to heat or the containment will not hold."' },
};

export const WEAPONS = {
  knife: { id: 'knife', name: 'COMBAT KNIFE', ammo: null, clip: Infinity, damage: 12, range: 0.95, rate: 0.42, spread: 0, pellets: 1, kick: 0.15, sound: 'knife', kind: 'melee' },
  handgun: { id: 'handgun', name: 'SERVICE PISTOL', ammo: ['handgun', 'handgun_enh'], clip: 8, damage: 15, range: 14, rate: 0.32, spread: 0.02, pellets: 1, kick: 1, sound: 'handgun', kind: 'gun' },
  shotgun: { id: 'shotgun', name: 'PUMP SHOTGUN', ammo: ['shotgun'], clip: 7, damage: 13, range: 7.5, rate: 0.95, spread: 0.13, pellets: 6, kick: 2.4, sound: 'shotgun', kind: 'gun' },
  magnum: { id: 'magnum', name: '.44 MAGNUM', ammo: ['magnum'], clip: 6, damage: 65, range: 18, rate: 1.05, spread: 0.012, pellets: 1, kick: 3.2, sound: 'magnum', kind: 'gun', pierce: 2 },
  bowgun: { id: 'bowgun', name: 'BOWGUN', ammo: ['bolt'], clip: 10, damage: 30, range: 16, rate: 0.85, spread: 0.01, pellets: 1, kick: 0.8, sound: 'knife', kind: 'gun', silent: true },
  sparkshot: { id: 'sparkshot', name: 'SPARK SHOT', ammo: ['spark'], clip: 8, damage: 22, range: 9, rate: 0.9, spread: 0.02, pellets: 1, kick: 1.4, sound: 'handgun', kind: 'gun', stun: 1.4 },
};

const HERB_MIXES = {
  herb_gg: { name: 'GREEN+GREEN HERB', heals: 78, cures: false, desc: 'Doubled green herb. Large heal.' },
  herb_gr: { name: 'GREEN+RED HERB', heals: 999, cures: false, desc: 'Full restoration.' },
  herb_gb: { name: 'GREEN+BLUE HERB', heals: 46, cures: true, desc: 'Heals and cures poison.' },
  herb_rb: { name: 'RED+BLUE HERB', heals: 6, cures: true, desc: 'Cures poison only.' },
  herb_grb: { name: 'GREEN+RED+BLUE HERB', heals: 999, cures: true, desc: 'Full heal and poison cure.' },
};

for (const [kind, def] of Object.entries(HERB_MIXES)) {
  ITEMS[kind] = {
    kind, name: def.name, category: 'herb', heals: def.heals, cures: def.cures,
    stack: 6, desc: def.desc, icon: ICONS.herb_g,
  };
}

/** [inputKinds...] -> output */
export const RECIPES = [
  { in: ['gunpowder', 'gunpowder'], out: [{ kind: 'handgun_ammo', count: 1 }], label: 'Reloading: 15 handgun rounds' },
  { in: ['gunpowder', 'gunpowder', 'gunpowder'], out: [{ kind: 'shotgun_shells', count: 1 }], label: 'Reloading: 8 shotgun shells' },
  { in: ['gunpowder', 'gunpowder_large'], out: [{ kind: 'handgun_enh', count: 1 }], label: 'Reloading: 12 enhanced rounds' },
  { in: ['gunpowder_large', 'gunpowder_large'], out: [{ kind: 'magnum_ammo', count: 1 }], label: 'Reloading: 6 magnum rounds' },
  { in: ['gunpowder', 'gunpowder', 'gunpowder_large'], out: [{ kind: 'bow_bolts', count: 1 }], label: 'Crafting: 10 bowgun bolts' },
  { in: ['green_herb', 'green_herb'], out: [{ kind: 'herb_gg', count: 1 }], label: 'Mixing: GREEN+GREEN (strong heal)' },
  { in: ['green_herb', 'red_herb'], out: [{ kind: 'herb_gr', count: 1 }], label: 'Mixing: GREEN+RED (full heal)' },
  { in: ['green_herb', 'blue_herb'], out: [{ kind: 'herb_gb', count: 1 }], label: 'Mixing: GREEN+BLUE (heal + cure)' },
  { in: ['red_herb', 'blue_herb'], out: [{ kind: 'herb_rb', count: 1 }], label: 'Mixing: RED+BLUE (cure)' },
  { in: ['herb_gb', 'red_herb'], out: [{ kind: 'herb_grb', count: 1 }], label: 'Mixing: G+B+RED (full heal + cure)' },
  { in: ['magnum_part_a', 'magnum_part_b'], out: [{ kind: 'weapon_magnum', count: 1 }], label: 'Assembling: .44 MAGNUM' },
];

/** match a multiset of kinds; 3-input recipes are matched literally */
export function findRecipe(kinds) {
  const sorted = kinds.slice().sort().join('+');
  return RECIPES.find((r) => r.in.slice().sort().join('+') === sorted) || null;
}

export const DROP_TABLE = [
  'handgun_ammo', 'handgun_ammo', 'shotgun_shells', 'green_herb', 'green_herb',
  'gunpowder', 'gunpowder_large', 'ink_ribbon', 'blue_herb', 'red_herb', 'first_aid', 'bow_bolts',
];

export function itemDef(kind) { return ITEMS[kind]; }
export function ammoPoolFor(weaponId) { return WEAPONS[weaponId]?.ammo || []; }

/** which item kind an ammo pool maps to */
export const AMMO_KIND = {
  handgun: 'handgun_ammo', handgun_enh: 'handgun_enh', shotgun: 'shotgun_shells',
  magnum: 'magnum_ammo', bolt: 'bow_bolts', spark: 'spark_ammo',
};
