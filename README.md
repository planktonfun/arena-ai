# DARKFALL — R.P.D.

A 1998-style survival horror game in the spirit of *Resident Evil 2*: a sprawling overrun
police station, fixed cameras, tank controls, ink-ribbon saves, and a dual-route
**Zapping** system where the second playthrough inherits the world the first one left behind.

Vanilla ES6 modules + a vendored copy of Three.js. No build step, no framework, no bundler.

---

## Run it

```bash
cd rpd-darkfall
node server.js 5174      # or: npm start
```

Open `http://localhost:5174`.

Deep links for testing:

| URL | Effect |
|---|---|
| `/?auto=1` | skip the title, start Leon / Scenario A |
| `/?auto=1&char=claire&scen=b` | Claire, Scenario B |
| `/?auto=1&room=library` | warp straight into a room |
| `/?auto=1&debug=1` | open the sandbox panel |

---

## Prologue — Hollow Creek

**PROLOGUE — HOLLOW CREEK** on the title screen (or `/?auto=1&prologue=1`) plays a
self-contained opening chapter with original characters: Deputy **Nora Hale** (playable)
and long-haul trucker **Wes Calloway**.

| Map | What happens |
|---|---|
| `pr_route9` — Route 9, county line | *Cutscene:* Nora's patrol car and Wes's rig arrive separately. Free roam; the laundromat is the only light. |
| `pr_laundromat` — Suds & Spin | *Cutscene:* they meet. Then the dead break in — hold the room while Wes hides behind the counter. |
| `pr_bridge` — Hollow Creek Bridge | *Cutscene:* the drive into town, the drawbridge opening, a runaway tanker, the fire that splits them up. Nora continues on the town side. |
| `pr_front_street` — Front Street | Fight up the street to the county sheriff's building; a closing scene ends the chapter. |

Cutscenes run in-engine (`src/systems/cinematic.js`): letterbox, camera cuts and pans,
dialogue lines, title cards, actors, vehicles, explosions. **Enter / Esc / E skips**; a
skipped scene still leaves the world in its end state. The story beats live in
`src/systems/prologue.js`, the maps in `src/world/prologueRooms.js`, the vehicles in
`src/world/vehicles.js`. End-to-end check: `node test/prologue.mjs [screenshotDir]`.

## Starting a game

Title → **NEW GAME** → pick a survivor → pick a route. **CLEAR ALL SAVES** wipes save
slots, cleared-route metadata and Zapping carryover behind a confirmation dialog. Both the big cards and the footer
buttons work (the cards are ordinary `<button>`s, wired as real click targets — they used
to be decorative, which made the menu look frozen).

The title's keyboard navigation yields to an open modal, so `Enter` confirms the picker
instead of re-triggering NEW GAME and bouncing you back a step.

**Saves and the preview sandbox.** The in-app preview runs the game inside
`<iframe sandbox="allow-scripts">`, where any `localStorage` access throws `SecurityError`.
All persistence goes through guarded helpers in `saveSystem.js`, so a blocked store reads
as "no saves yet" rather than crashing the start path. Saves work normally when the page
is opened directly.

## Controls

| Key | Action |
|---|---|
| ↑ / W | walk forward (along facing) |
| ↓ / S | walk backward |
| ← → / A D | **pivot** (tank turn) |
| Shift | jog / run — **loud** |
| Q *(or ↓+Shift)* | 180° quick turn |
| Space | dodge step (i-frames) |
| R *(hold)* | aim — sweeps auto-aim across threats in range + line of sight |
| F *(or click canvas while aiming)* | fire |
| E | interact / door / pedestal / typewriter |
| I | inventory · **B** item box (at a box) |
| Esc | pause · **`** sandbox |

---

## The building

```
      2F   [S.T.A.R.S. OFFICE]        [LIBRARY]
                  |                       |
      1F   [WEST CORRIDOR] --- [MAIN HALL] --- [EAST CORRIDOR]
             |        |             |
        [OPERATIONS][DARK ROOM]      |
      B1                            [JAIL] --- [PARKING GARAGE]
                                                 |
      B2                                       [LAB]
```

| Room | Role | Gate |
|---|---|---|
| **Main Hall** | hub, 3 medallion pedestals, item box | — |
| **West Corridor** | doors to Operations / Library / Dark Room | club key, spade key |
| **Dark Room** | safe room: typewriter + item box | — |
| **Operations** | vault release switch → magnum parts | key |
| **Library** | licker territory, shotgun, lion medallion | decoy — running here is death |
| **S.T.A.R.S. Office** | heart key, spark shot, notes | — |
| **Jail** | cells, diamond key | `jail_open` flag |
| **Parking Garage** | Tyrant arena, elevator shortcut, barrels | `stairs_open` flag |
| **Lab** | vaccine, G-strain encounter, ending | diamond key |

**Shortcuts:** three medallions in the hall set `stairs_open` (hall ↔ parking).
Wiring the parking elevator (`cord` for Leon, `hook` for Claire) makes a permanent
two-way shortcut and is the main route-efficiency payoff.

---

## The Zapping system (Scenario A → B)

Finish a route and the game writes a carryover blob (`localStorage: rpd_darkfall_zap_v1`):

* **World switches carry over** — `stairs_open`, `vault_open`, `jail_open`, `elevator_fixed`,
  `fuse_installed` stay exactly as the first protagonist left them.
* **Containers stay empty** — loot is tracked as `"roomId:itemIndex"`, so items taken in
  run A do not respawn in run B.
* **Bosses stay dead** — `bossesKilled` is inherited; you will not fight the Tyrant twice.
* **The Item Box transfers** — anything you stashed before the ending is in your pockets
  at the start of the next route.
* **Keys are contradictory** — `whichKey()` returns *your* exclusive key on A and *your
  partner's* key on B, because the first protagonist already took theirs. Exclusive quest
  items follow the same rule (`cord` ↔ `hook`).

The second run is therefore shorter in some places and harder in others: Scenario B adds
+18% enemy HP, +22% damage, two extra spawns per room and 15% less starting ammo.

---

## Enemies

| Type | Behaviour |
|---|---|
| **Zombie** | a slow, shambling 0.82 m/s. At grab range it **surges** to 2.35 m/s and latches on. |
| **Dog** | fast, wide hearing radius, lunges from off-camera. |
| **Licker** | **blind.** `sightRadius = 0`; it hunts `game.noiseLevelAt(x, z)` only. |
| **Tyrant / G-strain** | boss: phases, slam, charge, roar that resets your nerve. |

### Zombies: the full lifecycle

* **They stay on the floor.** The rig height is *assigned* every frame from the gait, never
  accumulated. It used to decrement, which sank the body a little further with every step
  until zombies were buried under the floorboards while still biting you.

* **They limp.** Not a walk cycle — a shamble. One leg is dead: it lags a quarter cycle
  behind, barely lifts, the shin never straightens, and the body drops hard onto it every
  step while the torso lists toward the dragging side. The bad leg is randomised per body,
  so a crowd never marches in step.
* **Shamble → lunge.** They close at a crawl, then burst forward the last metre
  (`lungeSpeed` is 2.8× their chase speed) and *grab* you.
* **Grabs and bites.** A grab locks the camera on the pair. You are held and bitten
  for ~14 damage every 1.1 s, and the character cries out. **Mash ↑↓←→ to break free**
  (5 inputs); the prompt shows a fill bar. Escaping shoves the zombie back and grants
  brief i-frames. Being staggered or shot off you also breaks the hold.
* **Bodies stay.** A zombie killed by gunfire or the knife goes down and *remains on
  the floor* — it never fades. Rooms accumulate their dead. The body lies on its back
  resting **on** the boards (`rig.rotation.x = -PI/2`, `rig.position.y = +0.2`, measured
  so its lowest vertex sits at y ≈ +0.01) with the arms flopped out to the sides and the
  head lolled over. It does not sink, and it does not clip through the floor.
* **They get back up.** ~34% of downed zombies revive after 2.6–6 s: the body twitches,
  then hauls itself upright over 1.4 s at 55% HP. Fire, acid and headshots leave a
  permanent corpse instead.
* **Some start on the floor.** ~22% of room spawns begin as corpses and rise when you
  come near.
* **Feeding.** Zombies can spawn knelt over a **civilian corpse**, chewing. The body
  (blood pool, splayed limbs) stays in the room forever. Disturb one — noise or line
  of sight — and it stands up and comes for you.

### The noise model

Player actions push decaying events into `game.noiseEvents`:

| Action | Strength | Radius |
|---|---|---|
| Standing still | 0 | — |
| Walking | 0.34 | 7 m |
| Running | 1.0 | 15 m |
| Gunshot | 1.0 | 26 m |
| Knife / silent weapon | 0.22 | 4 m |
| Explosion | 1.0 | 30 m |

`noiseLevelAt()` returns the strongest contributor with distance falloff and time decay.
A licker builds `alertness` from it; past 0.45 it screams and charges. Stop moving and it
loses you within a couple of seconds. That single rule is what makes the Library the
hardest room in the building.

---

## Status, health and voice

* **RE2 pulse meter.** The health bar is an ECG trace, not a rectangle: 72 bpm and a
  full-amplitude waveform when FINE, 104 bpm at CAUTION, 138 bpm and ragged with the
  trace dimming to 35% at DANGER. Stroke colour follows the condition.
* **Limping.** Below 32% HP the character slows to ~62% speed, drags one leg, lists to
  the side and clutches the wound with the free hand.

## Menus are not a pause

This is deliberate and it is the whole point: **opening the item box, the inventory or the
typewriter does not stop the world.**

* The **item box and inventory** dock to the right third of the screen as a side panel.
  The scene stays visible on the left and keeps running — enemies advance, hazards burn,
  corpses bleed. A red strip pulses down the panel's edge.
* The **typewriter** is a small card in the bottom-right corner with a flashing
  *THE ROOM DOES NOT STOP* warning. You pick a slot while something may be walking up
  behind you. `ESC` steps away.

Only true modals (death, endings, locked-door messages) halt the simulation.
* **Voice.** Synthesised formant shouts — smaller for a graze, bigger for a heavy hit,
  a rising startled cry on being grabbed, a pained double cry per bite, a gasp when the
  sprint empties your stamina, and a longer death cry. Leon's voice sits at ~168 Hz,
  Claire's at ~232 Hz.

---

## Blood

Three layers, because RE2 blood reads at three distances:

* **Pools** — every bite, wound and corpse leaves a stain that *widens over a few seconds*
  and then stays for the life of the room. Up to 70 per room, and the room keeps them
  until you leave. Blood never fades on its own.
* **Sprays** — a killing hit throws an arc of small sprites; gibs and bosses throw much
  more. Drops that land stain the floor.
* **Screen beads** — when you are bitten, blood hits the lens: irregular smears with
  drip tails, clustered toward the edges of the frame, that slide down and dry out.

Grabs, bites, gunshot wounds, zombie deaths and finished corpses all feed the system.

## Sound design

Everything is synthesized at runtime with Web Audio — no audio files.

* **Dread bed** per room profile (`hall`, `corridor`, `save`, `interior`, `library`,
  `jail`, `garage`, `lab`): a filtered noise room tone under a slow 0.16 Hz breathing
  swell, plus four detuned saw drones (root, octave, fifth) lowpassed to taste, plus a
  high shimmer that only fades in when you stop moving.
* **Distant events** every ~1.9 s: water drips, pipes knocking, muffled groans through
  walls, room creaks, low thuds. **Close groans** every ~5 s — the signature RE2 sound.
* **Creature voices:** zombie groans, death gurgles, the lunge snarl, the wet rise moan
  and rhythmic feeding chomps; licker scuttle/shriek/lash; dog barks and yelps.
* **Footsteps** per surface (stone, wood, metal, wet), and they are *loud*: a heavy low
  body for the weight going down, a bright heel transient, and a three-tap **slap-back
  echo** off the corridor walls plus a low thump returning from the far end of the room.
  Walking in an empty stone building should sound like walking in an empty stone building.
* **Door transitions** play the handle click, then a two-stage creak and a slam, timed
  against the 3D door.
* **Zombie groans** fire every 2–4 s per zombie within earshot, attenuating with distance
  and panning with position — the signature sound of the building being full of them.
* Bites add a wet **squelch** under the chomp.

---

## The door transition

A real 3D cut, and it happens in **steps**, the way RE2 does it:

1. **The handle turns** — the brass lever rotates in place on its axle (0.42 s), with a
   two-stage mechanical click (lever catching, then the latch letting go).
2. **The door is pushed in** — the panel swings slowly inward on its hinge over 1.65 s,
   easing in under its own weight and settling at ~93°. A wooden hinge groan runs for
   *exactly* as long as the panel is moving, with a stick-slip wobble on the pitch.
3. **It opens onto nothing** — the background is pure black and what lies beyond the
   doorway is pure black too. No corridor, no set dressing, no light spill into a room.
   Just a door, hanging in a void, opening onto the dark. That is the whole joke.

The camera is set **once**, at `(0, 1.42, 4.15)`, looking straight at the door, and is
never touched again. No pans, no pushes, no dollies. That locked-off framing is the RE2
language, and the code enforces it — `doorScene.js` has no camera animation of any kind.

The whole thing lives in its own throwaway three.js world (`src/world/doorScene.js`) with
canvas-generated wood/wall/floor grain. Locked doors play the handle turn then a dead
thunk, and spring back.

**Fixed cameras never move.** `CameraDirector` performs hard cuts between presets only.
There is no positional interpolation, no look-target easing and no dolly — if you cross a
camera region boundary, the frame *cuts*, full stop. The only concession is that if the
player would otherwise be completely outside the frustum, the look target is repointed at
them; that is a cut too, never a drift.

---

## Saving

Typewriters in the **Dark Room** (and the lab terminal). Three slots, `localStorage`
key `rpd_darkfall_saves_v1`. Ink ribbons are limited on STANDARD and HARDCORE; ASSISTED
gives unlimited ribbons for a first playthrough.

Difficulty (`assisted` / `standard` / `hardcore`) scales enemy HP, enemy damage, starting
ammo and ribbon scarcity.

---

## Architecture

```
server.js                 zero-dep static server (binds 0.0.0.0)
vendor/three.module.js    vendored three 0.160.1 (never a CDN)
src/
  renderer.js             PS1Renderer: low-res RT, dither+quantize post, vertex snap
  main.js                 boot, deep links, title keys
  game.js                 orchestrator: rooms, zapping, combat, saves, endings
  core/
    utils.js              clamp/lerp/damp/wrapAngle/mulberry32/circleVsRect
    input.js              Input + KEYMAP, edge-triggered take()
    audio.js              AudioEngine — all SFX synthesized with Web Audio
  world/
    cameraZones.js        CameraDirector + ROOMS (22 fixed presets) + SPAWNS
    walkmesh.js           Walkmesh: areas, blockers, surfaces, LOS segments
    zoneBuilder.js        ZoneInstance + ~50 prop builders, door/pedestal/terminal data
    textures.js           25 procedural canvas textures
    effects.js            Flame, EmberField, PuffPool, FlashPool
  entities/
    models.js             makePlayer(leon|claire)/makeZombie/makeDog/makeLicker/makeBoss/corpses/pickups
    playerController.js   tank controls, aim lock, recoil, reload, noise emission
    enemyAI.js            zombie/dog/licker/boss state machines, grabs, corpses, feeding
  systems/
    items.js              RE2 item DB, weapons, herbs, recipes, drop table
    inventory.js          slot inventory + Item Box + grid UI
    scenarioState.js      flags, looted set, bosses, whichKey(), zapping rules
    saveSystem.js         typewriter snapshots, zap carryover, meta/clear records
  ui/
    ui.js                 HUD, modals, scenario select, load menu, options
    debug.js              sandbox: warp, spawn, give items, flags, zapping
styles.css                CRT skin (scanlines, vignette, dither, grain)
```

### Rendering notes

Rooms render to a 640×480 render target at `resScale` (0.15 → ~240p for a chunkier PS1
look) and are upscaled with nearest filtering, then a post pass applies ordered dithering,
colour quantisation, damage tint. Geometry goes through a vertex-snap material patch so
vertices wobble like 1998 hardware. Cameras live **inside** the room shell and each owns an
XZ activation region; crossing a region boundary is a hard cut (or a short eased move).

---

## Debug / sandbox (`)

* warp to any of the 10 rooms
* spawn zombie / dog / licker / Tyrant / G-strain, horde, horde-kill, goose noise
* grant any item (every item in the DB is a button), all ammo, all keys, all weapons
* spawn a **feeding zombie** or a **corpse on the floor**, force a **grab**, drop HP to 25%
  to test the limp
* flip scenario flags one by one (`stairs_open`, `jail_open`, `vault_open`, `locker_open`,
  `fuse_installed`, `elevator_fixed`, `vaccine_taken`, `boss_trigger`)
* set / clear medallions, write / clear the zap blob, jump to the other route, trigger the ending
* free save / load, difficulty, ribbon mode
* live PS1 render sliders (res scale, vertex snap, dither, colour levels, scanlines)

---

## Tests

```bash
node test/cams.mjs        # static camera coverage check (each preset frames its zone)
node test/systems.mjs     # Playwright functional suite — needs the server on :5174
node test/smoke.mjs       # boot + walk every room, report console errors
node test/visibility.mjs  # player stays on screen in every camera region
```

`test/feat.mjs` and `test/feat2.mjs` cover this round of changes: Claire's rig, zombie
speeds, feeding, corpse persistence and revival, grabs/bites/escape, the limp, the pulse
meter scaling, the new voices, and the door transition.

`test/systems.mjs` covers the starting kit, aim lock, damage, reload, licker blindness and
alertness decay, the noise ladder, herb combining/healing, locked doors, medallion →
`stairs_open`, typewriter saves, ink-ribbon spending, save/load round-trip, the vault
switch, ending gating, zap carryover, Scenario B inheritance, key substitution, boss
persistence, barrel explosions, projectiles, the debug panel and death/retry.

`test/autocam.mjs` is the generator that produced the shipped camera placements
(writes `test/cams-tuning.json`).

### Confirming a kill, and the shove

- **The pulse flatlines when you die.** One last decaying contraction, then a
  still grey line at `0 BPM` labelled `DEAD` — no scroll, no noise, no
  afterimage. After ~10.5 s the corpse turns: the line recolours dull red, the
  label becomes `TURNING`, and the strip starts beating again at a cold
  **46 BPM** instead of a living 72–138.
  `playerController.beginTurning()` clears `deadTimer` when it finishes; if that
  is missed the HUD stays stuck on the flat line forever.
- **Escaping a grab shoves the zombie off you.** `playerController.shoveZombie()`
  moves the body 1.25–1.85 m away along a scattered angle (not straight back),
  in small steps so it slides around walls instead of through them. About a
  third of the time the shove puts it on the floor: it uses the same
  `enterDowned()` pose as a rising corpse, lies there for 2.4–4.4 s, then gets
  back up and comes at you again. A **living** zombie knocked down this way keeps
  its wounds (`enterDowned(seconds, { alive: true })`) — only a corpse that rises
  comes back at 55 % health.
- **Limbs must be flattened for any prone pose.** A body that goes down
  mid-stride keeps its walk-cycle leg angles; horizontal, those feet swing
  through the boards. `updateDead` and `updateDowned` both straighten the legs
  and shins along with the arms. Measured corpse min-Y: `+0.003…+0.013`.

## Round 4 — things that make the building feel inhabited

### You can hear them now
- **Zombie footsteps** (`audio.zombieFootstep`) are driven by **distance
  travelled, not a timer** (`enemyAI._stepSounds`), so the limp produces a
  naturally uneven rhythm. One leg drags: its step is quieter, arrives late, and
  adds a filtered scrape plus the rattle of whatever is in its pockets.
- **Bites** are three layers — jaw clack, wet crush, then tearing — and they
  replace `hitFlesh` on the zombie's ordinary swipe. A zombie does not punch.
- **Groans** were two quiet nodes at 0.16 gain and were swallowed by the room.
  They now run two detuned FM voices, a throat rasp, and a gurgling sub at ~2x
  the old level. A zombie needs to be audible from the next room to do any work.

### They persist, and they follow
- `game.roster` remembers **every enemy in every room**: position, yaw, HP,
  alive/downed state, awareness. `stashRoomEnemies()` writes it before
  `disposeRoom()` destroys the objects; `spawnRoomEnemies()` restores from it.
  A zombie you wounded in the corridor is still wounded and still where you left
  it when you come back.
- **Zombies open doors.** A zombie that loses sight of you has a chance to enter
  the `doorhunt` state, walk to the nearest door, and shove through it — you hear
  the creak, a groan, and a body hitting the door. It then reappears in that room
  with `lastRoom` set so the roster spawns it there.

### They get up
- Some kills leave a body that is only resting. `kill()` sets `riseAt` (32%
  chance); `updateDead()` waits, then **twitches** (irregular jitter, head
  lifting, torso rolling) for 2.4 s with a warning subtitle before standing up
  at 40% HP. The twitch window is deliberate — shoot it again or leave.

### Speed budget
| | m/s |
|---|---|
| Player walk | 1.72 |
| Player walk, limping (55%) | 0.95 |
| Zombie shamble (chase) | 1.38–1.60 |
| Zombie lunge | 2.55 |

A healthy survivor out-walks a zombie on foot. **A limping one cannot** — the
limp is what kills you. Sprinting into a zombie (`_sprintShove`, 0.85 s
cooldown, 16 stamina) bowls it over 78% of the time.

### Two bugs worth remembering
- **Unclosable dialogs.** `update()` early-returns while `ui.modalOpen`, so
  nothing in the game loop ever read the keyboard and a lock dialog was a trap.
  `Input.setKeyHook` existed but was never wired. It now dismisses on ESC / E /
  Enter / P **and clears `input.pressed`** — without that, ESC closed the dialog
  and the same edge immediately opened the PAUSE menu.
- **Items stuck in props.** Being walkable is not the same as being reachable.
  `_resolvePickupSpot` spirals outward from the intended spot until it finds
  floor a player can stand on to grab it. Four items were unreachable across the
  ten rooms; now zero.

### Reloading is a commitment
`startReload()` runs a real timer (handgun 1.45 s, magnum 2.5 s, shotgun 2.3 s)
and `animateReload()` plays three beats off normalised progress: the gun drops
out of the aim line, the left hand goes down for a magazine, seats it, racks the
slide, then the gun comes back up. You cannot fire until it finishes. Sound cues
are fired from the animation, not `setTimeout`, so they cannot drift.

## Round 5 — the dead stay dead, and then they do not

### Speed, again — the limp is the difference
| | m/s |
|---|---|
| Player walk | 1.72 |
| Player walk, **limping** (55%) | 0.95 |
| Zombie shamble | **0.82–1.02** |
| Zombie lunge | 2.30 |

Round 4 raised the zombie to 1.38–1.60 to make the limp matter, which was
wrong in the other direction: a corpse could out-walk a healthy survivor.
A shambling zombie is now **slower than even a limping player**, so you can
always back away — the threat is corners, stairs, and the lunge. The limp still
bites, because it also costs you the escape sprint.

### They are solid
`enemyAI.separateFromOthers()` runs every step: overlapping zombies push apart,
weighted by radius, capped per frame so they resolve smoothly, then re-checked
against the walkmesh so separation can never shove one through a wall. Corpses
are exempt — you may walk over a body, it is sometimes the only way through.

### Corpses persist — the actual bug
`_shouldSpawnHere()` used to return `false` for `!alive && !downed`, so **every
body was deleted the moment you left the room**. "Bodies persist" only ever held
while you stayed put. A body that has stopped moving is now a first-class roster
entry (`corpse: true`), restored lying exactly where it fell, from any room.

There was a second filter behind it: `onEnemyKilled` adds the deathKey to
`enemiesDead` (the "this spawn slot is finished" set) and `spawnRoomEnemies`
skipped anything in it. Corpses now bypass that check — a body on the floor is a
corpse, not a respawn.

### Bodies travel between rooms
`tickOffscreenRoster(dt)` runs off the roster while you are elsewhere: a corpse
that was still armed to rise gets up on its own timer, picks a door out of the
room it died in, and moves through it. If it walks into the room *you* are
standing in, you hear the door open.

### Your death
- The corpse used to **sink through the carpet**: `rotation.x = +(PI/2)` rolled
  it face-first and `position.y = -0.1` pushed it another 10 cm under. Now
  `-PI/2` (on its back, same convention as zombie corpses) with the rig lifted.
- `measureLowestPoint()` then measures the lowest corner of every mesh in world
  space and raises the rig to rest on the boards — min-Y `+0.010`. Chasing
  per-part magic offsets is how the zombie corpse got buried three times.
- **No retry modal.** It used to fire 0.9 s after death, so nobody ever saw the
  turn. ESC now offers the card; leave it alone and the game keeps running.
- The turn runs on **game time** (`turnDelay`), not `setTimeout` — a wall-clock
  timer kept firing after RETRY had reset the player and flipped a fresh run
  back into a corpse.
- At ~11.6 s the body rises at 12% HP and the HUD changes from
  `DEAD · 0 BPM` flat line to **`UNDEAD · -8 BPM`**: a negative rate, an
  inverted trace (it dips where a heart would spike), and a negative period so
  the waveform scrolls **right-to-left**.

### Rig gotchas worth remembering
- `player.rig.rig` is the rotatable group; `player.rig` is the part bundle.
- `localToWorld()` caches against `matrixWorld`. After mutating a pose you MUST
  `updateMatrixWorld(true)` before measuring, or you measure where the body
  used to be standing.
- A per-frame `rig.position.y = ...` in an animation A-loop will overwrite a
  clamp applied once. Guard it (`if (!clamped) ...`).

## Round 6 — doors, followers, and the retry card

### Doors no longer hurt
`_worldStep()` ran every frame during a door transition. The player object still
held the **old room's** coordinates while the **new room's** enemies were already
live, so they were placed relative to a player standing somewhere else — they
attacked empty air, and the moment `loadRoom()` moved the player those
already-connecting hits landed. Three fixes:

1. `update()` returns early while `transitioning` — nothing moves while the
   screen is black.
2. On arrival the player gets 1.6 s of invulnerability.
3. Anything mid-windup on arrival is reset and given a fresh attack cooldown.

Verified live with real keys: `west_corridor → main_hall`, HP 120 → 120.

### They follow you through doors
`followPlayerThroughDoor()` runs the instant you open a door. Any zombie that was
**aware** and within 7 m of that door is moved into the destination room on a
staggered ring 2.2 m+ out, `aware: true`, and told the subtitle "Something
follows you through."

The subtle bug behind it: `stashRoomEnemies()` then wrote the *old* live enemy
object back over that follower record, stranding it in the room you were leaving.
It now skips any entry whose `lastRoom` has already moved on.

### A turned player is one of them
If `player.hasTurned`, `perceive()` returns early and `_worldStep` forces enemies
out of chase/windup/attack/grabbing. They wander past you. Anything holding you
lets go. Verified: three zombies at 0.7 m for 8 s, HP unchanged, all `wander`.

### They stop to attack
`doWindup()` used to keep calling `moveForward(grabSpeed)` right up to the
strike, so a zombie could close the last metre *and* land the blow in one
motion. It now turns on the spot with zero forward motion, and `doAttack()` holds
its feet for the full swing (0.55 s) before returning to chase. Measured over
6 s of chasing: **0 of 33 windup frames moved, 0 of 1 attack frames moved.** The
windup is longer (0.54 s) because it is now the readable window where you dodge
or shoot.

### RETRY is always reachable
The card used to require knowing to press ESC. It now comes up by itself 3.2 s
after you drop (or 4.5 s after you have turned), and comes back if you dismiss
it. If the body finishes turning while the card is open, the card closes itself
so it never covers a player who is on their feet.

## Round 7 — the building moves without you

### Zombies actually travel now
`tickOffscreenRoster()` had `if (entry.alive) continue` at the top, so **only
rising corpses ever moved** — a living zombie was pinned to the room it spawned
in forever. Rewritten as a cheap off-screen life: each roster entry gets a
`wanderAt` clock, and when it expires the zombie picks a door out of its current
room and steps through, landing inside the destination near that doorway.

Exits are weighted **away from the room you are standing in** (80%), so the
horde spreads through the building instead of all walking into your lap, and if
one does enter your room you hear the door.

Simulated 6 zombies seeded in one room for 5 minutes of game time:

```
hops per zombie: [25, 24, 21, 24, 23, 22]    ← rooms traversed
path of one:  library → west_corridor → library → west_corridor →
              operations → west_corridor → operations → west_corridor →
              main_hall → parking → lab → parking → lab → parking →
              main_hall → east_corridor → main_hall → parking → lab →
              parking → jail → parking → lab → parking → jail
```

### Idle groans, and why they were inaudible
The enemies' groan timer was fighting a **fake** one: `startAmbience()` ran a
`setInterval` that fired `zombieGroan()` on a dice roll with no zombie attached.
The building groaned constantly while the real zombies were almost silent, which
teaches the player to ignore the most important sound in the game. That phantom
is now disabled — every groan comes from a zombie that exists.

The real ones also carry further: range 18 m → **24 m**, attenuation
`1 - dist/30` instead of `/16` with a 0.35 floor (a zombie 16 m away used to be
clamped to near-nothing), zombies at rest groan **less** often than agitated
ones (so a room going quiet reads as a threat), and the `world` bus went 0.8 →
1.15 to clear the ambience bed.

### You turn into a zombie properly
`turnIntoZombie()` repaints the rig on the final frame of the turn: skin to the
horde's sallow `0x8a9478`, jacket to dead brown, hair and trousers darkened,
everything else pushed toward the same sick green cast. The gun is hidden and
the muzzle light switched off. The silhouette is still recognisably Claire —
that is the point — but the colour reads instantly.

`updateWander()` then takes over: input is ignored entirely and the body picks a
walkable point 1.5–6 m away, turns toward it at its own pace, and shambles there
at 0.55 m/s, groaning on a timer. Verified: 480 frames of wandering, 4.04 m
travelled, `state: 'walk'`, `-8 BPM`, `UNDEAD`.

### The death card
`#modal.death-card` pins the box to the bottom centre and drops the black
backdrop to fully transparent, so the room keeps playing behind it and you can
watch the body flatline. The CSS gotcha: `.overlay` is a **column** flexbox, so
`align-items` is the horizontal axis and `justify-content` the vertical —
swapping them is what pushed the card off to the right and floated it up the
screen. Measured after fixing: 32 px from the bottom, 0 px off centre,
`background: rgba(0, 0, 0, 0)`.

## Round 8 — dying has consequences on the floor

### The retry card stays up after you turn
Round 7 closed the card when the body finished turning, which stranded the player
as a zombie with no obvious way back to a title screen. The run ended the moment
you died — being a zombie is not a second chance. The card now **stays up** and
reappears after dismissal whether or not `hasTurned`, at 3.2 s pre-turn and 3.0 s
post-turn. The turn still plays underneath it.

### The horde eats the body where it lies
The existing `feed` state was built for **civilian** corpses: it spawns its own
prop and hauls the zombie down over it. Pointing that at the player would have
spawned a duplicate body next to yours and stood the zombie up.

`enemyAI.feedOnPlayer()` is a separate mode:
- **no prop** — the player's prone rig *is* the body
- kneels beside it at 0.62 m, never on top
- `doFeedPlayer()` re-asserts the pose every frame: `rig.rotation.x ≈ 0.72`,
  `rig.position.y = -0.30`, head down, arms reaching and tearing
- bites on a 1.35–2.85 s timer, with blood pooling at the body
- `animate()` returns immediately while `feedingPlayer` — the walk cycle was
  running over the top of the feed pose and standing the zombie back up, which
  is exactly the bug

`game._convergeOnBody()` runs in `_deadStep`: up to three zombies walk to the
body (ignoring live-player logic), and anything mid-chase is forced
`aware = false` since a corpse is not something you can perceive.

The player's prone pose is also re-asserted every frame now — a leftover dodge
pose from the frame you died would otherwise leave the body sitting upright while
it was supposedly being eaten.

Measured: 3 feeders, `rig.rotation.x 0.72`, `rig.position.y -0.30`, distance
0.62 m, player body `rotX -1.54` for the entire window.

## Round 9 — one foot, one sound, one move

### Zombie footsteps are the player's footsteps
`audio.zombieFootstep()` was a separate, thinner sound. Zombies now call
`audio.footstep()` — **the same weight layers and the same three echo taps**
bouncing off the walls — at 0.20 volume on the good leg and 0.13 on the bad one,
plus `audio.zombieDrag()` for the scrape. A zombie now sounds like a body moving
through the same room you are standing in, because it is the same sound.

### A zombie has exactly one move: the grab
`doAttack()` had a fallback that dealt 60% damage when a grab failed, plus a
direct swipe if `hasGrabbed` was already set. So "only grabs" was not true — you
could be whittled down by failed grapples without ever being held. Both are gone.
A missed grab now costs the zombie 0.9 s of cooldown and plays `struggle()`.
The only way a zombie hurts you is by getting hold of you and biting.

Verified by driving 400 attack resolutions with `beGrabbed` forced to fail:
**400 grab attempts, 0 direct damage, 0 HP lost.**

### Turning no longer freezes the game
`update()` early-returns while `ui.modalOpen`, and the retry card is designed to
stay up. Those two facts together meant that the moment you finished turning, the
whole world stopped dead — the body froze mid-shamble and nothing in the room
moved. The modal branch now still runs `updateWander()` and `_worldStep()` when
`player.hasTurned`; only *input* is swallowed. Measured: the body travels 0.82 m
behind the open card.

### RETRY gives you a survivor back
`retryRoom()` never cleared `hasTurned`, so pressing RETRY after dying respawned
you **still a zombie** — green, shambling, unable to interact. It now clears
`hasTurned`, `turning`, `turnDelay`, `forcedLimp`, `deadTimer`, `_deadClamped`,
`wanderTarget`, resets every limb rotation, and calls
`player.restoreHumanLook()`, which copies the original palette back from a fresh
`makePlayer()` rig. Verified: `turned: false`, 0 green-dominant materials, HP 120.

### Real limping
The old limp was the normal walk cycle with the bad leg's swing scaled to 45% —
a smooth walk at reduced amplitude. A real limp is asymmetric in **time**, not
just amplitude. `animate()` now builds it from four parts:

- **the good leg does all the work** — full stride, plants, carries the body
- **the bad leg cannot bear weight** — it lags 0.62 of a cycle, only manages a
  0.20 rad arc, and its knee is a *hard floor* at 0.62+ rad (a sprained knee
  physically cannot extend, so it clamps rather than easing)
- **the body drops onto the good leg and heaves back up** — the vertical travel
  is `(1-eased)^2.4`, so it falls fast and recovers slowly
- **the hip lists** up to 0.34 rad toward the good side, with the head dipping
  with it

Footfall spacing is uneven too: 0.95 s onto the bad foot, then 1.85 s for the
good one. Measured over 400 frames: leg amplitude ratio **2.65×**, body drop
**56 mm**, hip list **0.115 rad**, knee minimum **0.81 rad** (never straightens).

### A turned player limps
`forcedLimp` is set by `turnIntoZombie()` so `player.limping` returns true
regardless of HP (a turned body sits at 12% HP, which the normal ramp would read
as barely limping), and `limpAmt` is pinned at 0.9. Measured gait ratio on the
turned body: **3.38×**.

## Round 10 — limping is a movement problem, not a pose problem

Rounds 8 and 9 both animated the legs and left the movement alone. The body kept
translating at a constant, smoothly-interpolated velocity while the limbs waved,
and the eye instantly reads that as **sliding** — a mannequin carried past the
camera. No amount of joint work fixes it, because the fault is in the locomotion.

### `src/core/limpGait.js`
The gait clock is now the single source of truth and it drives **both** the
translation and the pose:

    const dist = gaitAdvance(gait, wanted);   // how far it ACTUALLY gets
    const pose = limpPose(gait);              // and what that looks like

Because both come from the same `s`, the feet land where the body is. That sync
is the entire difference.

**The cycle** — one full two-step gait, `s = 0..1`:

| s | phase | what happens |
|---|---|---|
| 0.00–0.10 | hesitation | shifting onto the good foot, almost no travel |
| 0.10–0.52 | drive | the good leg pushes; the fastest part of the cycle |
| 0.52–0.70 | **stall** | weight *must* move to the dead leg, which won't hold it. Travel drops to ~10% |
| 0.70–0.88 | hop | a short hurried transfer — a sprained leg can't push off |
| 0.88–1.00 | recovery | the dragging foot scuffs to a stop |

The speed tensor integrates to a mean of exactly 1.0, so a limping character
still covers the same ground per second — it just covers it violently.

Two further touches sell it. `.phase` advances on **effort, not distance**, so
during a stall the feet keep shuffling while the body gets nowhere — which is
what struggling to walk actually looks like. And roughly one cycle in seven sets
a `stumble` flag that cuts travel to a quarter and adds an extra body drop.

### Wired into everything that walks
- **the player** — translation gated by the clock; `tryMove` receives the gated
  distance, not the nominal one
- **the turned player** — same clock in `updateWander()`, so the body you watch
  shamble around after death actually falters
- **enemy zombies and the boss** — same clock in `moveForward()`, so the horde
  lurches rather than glides
- **footsteps** — now fired off cycle crossings at `s=0.52` (the good foot
  plants, heaviest sound) and `s=0.86` (the bad foot scuffs, quiet and dragged).
  A free-running timer could never stay in sync with a lurch.

### Measured
Healthy walk: `cv 0.000` — perfectly even, as it should be.
Limping walk: `cv 0.624`, speeds ranging **0.106 → 1.96 m/s (18.4× variance)**,
travelling 0.967 m/s against a nominal 1.72 × 0.55 = 0.946 — same ground, wildly
different rate. During the stall phase the body advances 0.0042 m/frame against
0.028 m/frame during the drive (**6.7×**). Turned body `cv 0.643`; enemy zombies
`cv 0.684`.

## Round 11 — grabs that work, feet that land, and a horde worth looking at

### The grab only worked once, ever
`player.releaseGrab()` never told the zombie the hold was over. Because a zombie
is coded to grab only `if (!this.hasGrabbed)`, and nothing ever cleared the flag
on escape, **any zombie you broke free from could never grab again** — it would
walk into you and stand there for the rest of the game. `releaseGrab()` now
clears the zombie's `hasGrabbed`/`grabPending`, sets a 1.1 s `grabCooldown` so it
cannot instantly re-grab, and drops it back to `chase`.

### Some zombies hovered, others sank
The gait posed the legs and then never checked where the feet ended up. Measuring
the lowest mesh point over a walk cycle gave **-17 cm (through the floor) to
+4.6 cm (floating)** — a 21 cm swing driven purely by gait phase and which leg
was the dead one. That is why some hovered and some did not: it was never a
per-zombie bug, it was the pose being applied without a ground solve.

`groundContact()` in `limpGait.js` now measures the eight corners of each leg
mesh (so a rotated foot is measured properly) after the pose is applied, and drops
the rig so the lowest foot sits exactly on the floor. It runs every frame, because
a limping body stands at a different height on every beat. Measured across 890
samples on 10 zombies: **-0.002 m to +0.014 m**. The player rig gets the same
treatment.

### Being bitten is now visible
Holding you used to be a proximity pose — the zombie stood there gripping while
the HUD told you to mash. `updateGrabbing()` now runs a three-stage loop:

| stage | time | what happens |
|---|---|---|
| lean | 0.55 s | pulls you in, jaw opening |
| **bite** | 0.18 s | head **snaps** down onto the throat |
| tear | 0.75 s | wrenches back, blood comes with it |

On the bite frame: `audio.bite()` **and** `audio.feeding()`, a 9-particle blood
spray aimed off the victim, a puddle under them, and a camera shake. Measured over
8 s of holding: **5 bites, 5 bite sounds, 14 sprays, 5 puddles, 0.78 rad of head
travel**.

### The horde has a wardrobe now
Shirt palette reworked to lean on pale tones — dirty white `#d6d2c4`, stained
bone `#cfc8b4`, pale hospital grey `#bfc4bd`, linen `#e0dccd`, cigarette grey
`#9aa2a0` — because a blood stain on a white shirt is the most legible way to
read "this thing has been eating" from thirty feet away. One R.P.D. uniform and
one brown civilian remain for variety.

Every zombie carries **at least one wound**, placed and rotated by variant
(chest / gut / flank / shoulder) in three layers: a saturated crimson core, a
transparent wet halo, and a smear running down. The first pass used
`0x3d0808`-style dried blood, which rendered as **invisible black** under this
game's dim warm lighting — the stains existed but nobody could see them. They are
now `0x9e1410` with a faint emissive, so they read as wet at a distance.

### You faced the wrong way coming out of a door
`main_hall`'s `from_west` and `from_east` spawn yaws were both **inverted**, so
stepping through the west door and back out left you staring at the door you had
just walked through. Fixed the data — and then stopped trusting the data
entirely: `loadRoom()` now derives the arrival facing from the door itself
(`atan2(player - door)`), which cannot be wrong because it is computed from where
the door actually is. Verified over 8 door hops, all facing away (dot = -1.00).

## Round 12 — the stuck LOCKED window, and why zombies were still black

### The LOCKED dialog was never stuck — it was being reopened
`useDoor()` opened the "It needs the SPADE KEY" dialog and then `return`ed
**without disarming the door**. The proximity trigger re-fires on any armed door
you are standing inside, every single frame, so the dialog was rebuilt one frame
after you dismissed it. CLOSE worked perfectly; you simply never saw the result.

A refused door now sets `door.armed = false`, so it goes quiet until you step out
of its radius — one dialog per approach, re-arming as soon as you walk away. As a
second line of defence, `updateInteractions()` will not fire a door while
`ui.modalOpen`, so dialogs can never stack.

Verified: stand on the locked stairwell trigger, dialog opens, CLOSE dismisses,
**0 reopens over 4 s of real frames**, and it is still offered again after
walking away and coming back.

### Zombies were wearing black because of `Math.random() * 4`
The wardrobe had seven entries, but the spawner picked
`Math.floor(Math.random() * 4)` — **only the first four were ever reachable**.
The fallback spawner did the same, and a third path passed no variant at all.

Two fixes: the range now uses an exported `ZOMBIE_VARIANTS`, and the palette was
**reordered so any prefix of it is still mostly pale**. The single dark R.P.D.
uniform moved to the end, where a small room's roll cannot easily land on it.

Measured over 96 real in-game spawns across four rooms: **0% dark shirts**,
median luminance 200/255, six distinct pale tones.

### (Round 11 follow-up) the spawner draws the whole wardrobe
`new Enemy(...)` from the fallback path passed `{}` and therefore always took a
random variant — but from the truncated range above. It now passes an explicit
variant over the full range.

## Round 14 — the camera was rotating, and the horde never let go

### Fixed cameras now actually never rotate
The camera was pinned to its preset, but a block called *"keep the player in
frame"* ran every frame after that: measure the angle to the player, and if they
had drifted outside the frustum, move the look target onto them. It seemed
harmless because it only engaged when the player was off-screen — but it meant
the view was **continuously rotating** whenever you walked near the edge of a
preset's coverage. That is exactly the free-camera feel RE2's fixed shots don't
have, and it was my own safety net doing it.

Removed outright. A fixed camera's whole character is that the angle is a
decision someone made, not a value that tracks you. Walking out of a preset's
frame should put you out of frame; changing shots is `pickPreset`'s job, via a
hard cut. The camera is now pinned, full stop.

`lookAt` was also being re-evaluated 60×/sec with an unchanged target. It now
only runs while a shake is active, and when the shake decays the view snaps back
to the authored angle exactly rather than near-enough.

**Verified** by walking the player through a full lap of all 9 rooms and
recording the quaternion every frame — 600 frames per room, grouped by preset:
max drift **0.000000** everywhere. The test was validated by re-injecting the old
behaviour, which produced **174–180 distinct orientations** in the same window,
so it genuinely detects the failure.

### Zombies lose interest in the corpse
They used to kneel over the body indefinitely — for the rest of the run. Each
zombie now gets a `playerFeedLeft` of 14–24 s (staggered, so they don't all
leave at once). When it expires they stand, step clear of the body, and go back
to wandering the building.

Two details that were needed to make it stick:

- `_convergeOnBody()` walks *anything* within 9 m back onto the corpse, so a
  zombie that got up would be dragged straight back down the next frame. They now
  set `corpseDone` and are skipped; a zombie that was never close enough also
  sets it, so distance doesn't reset the behaviour.
- `leaveCorpseSite()` pushes the zombie out past the 1.15 m feed radius before it
  starts wandering, so it does not immediately re-trigger.

**Verified** on a real death with three zombies: feeding from t=1 s, all still
feeding at the turn (t=13 s), then **all three clear by t=25 s**, ending in
`wander` at 4.9–8.9 m from the body with none kneeling.

## Round 15 — three things the last round broke

All three were mine, and all three came from the Round 14 camera fix.

### Corner switching stopped changing the angle
Removing the per-frame `lookAt` was right, but I replaced it with *nothing* —
the orientation was then only ever set inside a shake. `applyPreset()` moved the
camera to the new corner and left the old angle in place, so a corner switch
looked like the entire room sliding sideways under a static view. Switching
"stopped working" in the sense that mattered: the shot didn't change.

`applyPreset()` now raises a `_needsAim` flag and `update()` re-aims exactly once
per shot. One aim per cut, none in between. That is the distinction the user
asked for — no *movement or rotation*, but cuts still cut.

Verified across all 10 rooms: every defined preset is reachable by walking
(3/3, 2/2, 1/1 as authored), every preset aims at its authored target (dot
1.000), drift within a shot is **0.000000**, and adjacent shots differ.

### Trails never appeared while zombies were alive
`_bleedTrail()` gated on `this.leaveCorpse`, which is only ever set **inside
`kill()`**. So a living zombie never bled; only corpses did, which is the one
case where a trail is pointless. It now gates on `alive` and the type.

Verified: a living zombie walking 11 m drops 18 beads.

### Normal walking stopped moving the legs
When the limping branch was rewritten it took `r.legL.rotation.x = ...` with it
and the healthy path never got its assignments back. The swing was computed every
frame and then discarded — arms and body bobbed, legs stayed locked. Since the
limp branch returns early, this path only runs for a normal walk, so the two
missing lines were the *entire* animation.

Restored, with knee flexion on the back-swing so it reads as a step and not a
scissor. Verified: 0.97 rad swing on each leg, 0.50 rad of knee bend, and the two
legs correlate at **-1.000** — perfectly antiphase.

---

## Round 16 — cameras that actually show you

The report was specific: *"in rpd main hall the cameras pointing at walls are
still not displayed, you can't see your character near walls and doors."*

Both halves were true, and both had the same root cause — camera presets were
only ever checked for **where they aim**, never for **who is on screen**.

### The hall had three dead zones

`framechk.mjs` projected every standable point in the hall through the live
preset and printed an ASCII coverage map. Rows `z = 12…16.5` came back 100%
off-screen: that is the whole entrance strip, both corridor doors and the B1
stairs door. `mh_s` was *positioned inside the region it was meant to cover*
(`[0, 4.6, 15.6]` looking north), so everything on the south wall sat behind the
lens. The side walls were half-cut in `mh_c`/`mh_n` for the same reason.

The hall is now **eight shots**: two across the south band, two across the
centre, four narrow columns up the north end. Each placement was solved against
real geometry — frustum test **and** an occlusion raycast — with a penalty for
un-natural angles so the result isn't a top-down plan view.

### Two shots had a wall 0.8 m in front of the lens

`mh_c_e` and `mh_n_e` framed the player perfectly and were still useless: a
wall stood 0.84 m from the camera. Framing says nothing about line of sight.
Every new shot is now scored on `min(framed, clear)` — a shot has to both
contain the player and have an unobstructed path to them.

### The picker could lose you at region seams

Regions are floor rectangles, and a shot tuned to one can still miss a player
standing at its edge. `pickPreset()` now checks the chosen shot with
`framesPlayer()` and, if it misses, prefers the current shot (no flicker) and
otherwise the shot that puts you nearest the middle of the frame. In live play
this reassigns 13 of 367 sampled hall positions — real seams that used to be
dead.

### Five rooms were only partly covered

Once the test measured all ten rooms instead of just the hall, `dark_room`,
`operations`, `stars_office`, `jail`, `parking` and `lab` all had gaps of
4–25%. A single corner camera cannot hold a 9×9 or 20×20 room; they were split
in two, and `jail`/`parking`/`lab` needed a wider FOV to reach their far walls.

### The test was measuring the wrong floor

The first version of this test sampled every point inside a walk rectangle. It
kept reporting failures in the north hall that turned out to be **floor under
the grand staircase** — inside the rectangle, `isWalkable()` says yes, but a
blocker makes it unreachable and no player can ever stand there. The test now
flood-fills from the player's real position through the blockers, so it only
ever judges places you can actually be.

Two smaller corrections, both cases of a test lying about the game:

- A spot where the chest is just below the frame line but the head and shoulders
  are in shot is **not** a failure. It now samples four heights.
- Being hidden by a **statue** is correct, physical behaviour — RE does it
  constantly. Only a **wall-sized** occluder counts as a defect.

### Verified

`test/features15.mjs` (new, 21 checks):

- every reachable spot in **all 10 rooms** is on screen — 10,452 spots, 100%
  (`main_hall` alone: 3,331 spots, 0 off-screen)
- you are visible at the B1 stairs door, the south wall, all four corners, both
  corridor doors and the north crest wall
- no shot has its view blocked by a wall
- no page errors

`docs/main-hall-shots.png` — nine frames from around the hall, Claire visible
in every one.

Full regression: **16/16 suites green.** `features14`'s two camera assertions
were stale (they walked a fixed spiral that no longer matched the new regions)
and were rewritten to sweep real standable floor.

---

## Round 17 — doors you can see, loot you have to find

Three reports, and the first one was much worse than it looked.

### There were no doorways. Anywhere.

*"the door is not visible in the walls on rpd main hall"* — the door was not
invisible, it was **buried**. `pWall()` built every wall as a single solid box,
and `pDoor()` dropped a 0.14 m panel inside that box. A 14 cm door inside a
1.2 m wall is 100% masonry, and the B1 stairs door sat 0.2 m inside a 9 m wall
segment. Every one of the game's 20 doors was a decorative panel sealed inside
solid geometry — the doorway you walked through did not exist.

Walls now take `openings`. Each one is cut into the geometry: the wall splits
into the solid pieces either side of the hole, a lintel spans the top, and a
darkened recess fills the back half of the thickness so the doorway reads as a
passage with depth. Because there are a dozen walls across ten rooms, the
openings are **derived from the door list** rather than hand-annotated — any
wall whose footprint contains a door gets a hole there. Walk blockers are laid
down per solid segment, so nothing invisible stops you in the doorway.

Two follow-on bugs fell out of this:

- The door slab is offset along its local +z, but several doors are authored
  with that facing pointing *into* the masonry, so the panel ended up behind the
  wall or floating outside the room. `_roomNormal()` samples the walkmesh on
  both sides to find which side is actually the room.
- Drawer/chest prompts took the *first* interactable in range rather than the
  nearest, so a chest behind you could steal the prompt from the one you were
  standing at.

### The doors still weren't on screen

Fixing the geometry was not enough. The hall's shots were graded on floor
coverage alone, so they framed carpet and put the walls at the frame edge. A
single shot wide enough to hold 11 m of hall physically cannot also be aimed
flat at a side wall — the solver tops out around 71% coverage for a
door-facing shot.

So each corridor door got its own shot: a narrow strip in front of the doorway,
lens on the opposite side of the hall, aimed at the wall. Both solve at **100%
framed, 100% unobstructed, doorway centred** (NDC 0.00, 0.01). `pickPreset()`
changed to prefer the **nearest region centre** instead of the smallest area,
so as you walk up to a door the view cuts to the doorway shot and cuts back when
you leave.

### An item you could never collect

*"in east corridor theres an item that cannot be obtained and blocked by an
obstacle"* — all three items in that corridor had spawned inside things: two
in a wall and a crate, one on a desk. The shelf of shells sat **3.8 m from any
floor a player could stand on**, so it glowed at you forever. The same bug
turned up in the west corridor, the jail and the parking garage (1.9–4.6 m from
reachable floor).

`_snapPickupsReachable()` is the backstop: after a room spawns its items, it
flood-fills the real standable floor from where the player is standing and snaps
anything stranded to the nearest reachable tile. Ten rooms, zero stranded items.

### Loot is found, not signposted

*"its more preferable to put items inside drawers or containers than a glowing
item on the ground, its a horror game its not suppose to hand hold you"*

New `drawer` prop: a chest of drawers with a carcass, a top, and individually
animated front panels. It offers nothing until you are within 1.15 m and get
`[E] SEARCH THE FILING DRAWERS`. Searching slides the fronts out in sequence
with a wooden scrape and a knock (`audio.drawerSlide()`), hands over the
contents, and then reports **empty** forever — no re-rolling, no hint that it
was worth opening.

The east corridor now holds no floor loot at all: a filing chest (6 shells, a
red herb) and the desk drawers (the spade key). Floor pickups that remain
elsewhere lost their beacon — the additive halo dropped from 0.72 to 0.34 at
0.22 opacity and the glowing ground ring became a plain contact shadow. From
across the room an item is now a dull shape on the floor.

### Verified

`test/features16.mjs` (new, 9 checks):

- every doorway is a real opening, raycast through the wall thickness
- every hall doorway is framed when you stand at it (`mh_dw_w`, `mh_dw_e`,
  `mh_s_w`, all NDC ~0)
- no item and no container is stranded out of reach, in all ten rooms
- the east corridor has zero floor loot
- searching a drawer slides it 0.34 m open and yields exactly its contents
- a searched drawer reports empty
- no page errors

Full regression: **17/17 suites green.** Hall coverage held at 3,341 reachable
spots, 100%, now across ten shots.

`docs/doorways.png` — west door, east door, and the B1 door in play.
