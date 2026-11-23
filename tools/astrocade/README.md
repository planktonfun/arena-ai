# Hollow Creek

A PS1-style survival horror game with fixed camera angles and tank controls. One night in
a river town: county deputy **Nora Hale** and long-haul trucker **Wes Calloway** meet in an
all-night laundromat, hold it against the dead, lose each other on the drawbridge, and
fight through the Hollow Creek County Sheriff's Office to make a 5 A.M. train.

## How it plays

- **Prologue:** Route 9, the laundromat siege (Wes covers you from the counter), the bridge
  crash, Front Street.
- **Sheriff's Office:**
  - Keys open the Records Room and Dispatch.
  - A personnel roster gives Det. Marsh's locker code (417).
  - The locker holds the main fuse and a shotgun.
  - The fire panel opens the basement, where a generator needs the fuse and a jerry can.
  - With the power back, the radio gives the flood-hatch code (1937).
  - The Medical Examiner's office holds the mutated Sheriff. Kill him, then escape through the storm culvert.
- **Saving:** typewriters save the game, and saves follow the player's account. **RETRY ROOM**
  after a death keeps everything you carry.
- **Help:**
  - The objective line under the screen always names the next step.
  - **?** on the controller (or WALKTHROUGH in the title and pause menus) shows the whole route and both codes.
- **Leaderboard:** the clear time (fastest first).

## Controls

| Touch | Keyboard | Action |
|---|---|---|
| D-pad | Arrows / WASD | walk, back up, turn (slide the thumb to walk and turn at once) |
| RUN (latches) | Shift | run |
| AIM (latches) | R (hold) | raise the gun; turn with the D-pad |
| FIRE, or tap the screen while aiming | F | shoot |
| USE | E | search, talk, open, continue dialogue |
| TURN | Q | quick 180° turn |
| DODGE | Space | sidestep |
| BAG | I | inventory: heal, equip, combine |
| MENU | Esc | pause; skip a cutscene |

## Code structure

- `index.html`: the game's DOM (screen, HUD, menus, dialogue, keypad) inside a 360×640
  `#frame`, with all CSS inline. The frame is scaled to the 720×1280 iframe.
- `game.js`: `run(mode)` → `startHollowCreek(mode)`.
- `src/hollow-creek.js`: the whole game as one ES module, generated from the source tree. Each
  `// src/…` comment marks where a source file begins:
  - `src/astrocade/`: the platform layer.
    - `entry.js`: boot, mode switching, CDN sounds.
    - `shell.js`: portrait frame, objective strip, tap-to-continue, edit mode.
    - `touchpad.js`: the controller, which sends the same key events as the keyboard.
    - `storage.js`: saves through `lib.saveUserGameState`.
  - `src/platform.js`: haptics (`lib.haptics.play`) and the leaderboard post.
  - `src/boot.js`, `src/game.js`: the boot sequence and the game orchestrator (rooms, doors, combat, saves).
  - `src/systems/`:
    - `prologue.js`, `chapter.js`, `cinematic.js`: the story director and cutscenes.
    - `inventory.js`, `items.js`: items and the item box.
    - `saveSystem.js`: saves.
    - `ally.js`: Wes as a companion.
  - `src/world/`:
    - `cameraZones.js`, `prologueRooms.js`: room data.
    - `zoneBuilder.js`: builds the rooms in three.js.
    - `doorScene.js`: the door transition.
    - `textures.js`: procedural PS1 textures.
  - `src/entities/`:
    - `playerController.js`: tank controls and weapons.
    - `enemyAI.js`: zombies, dogs, the Sheriff.
    - `models.js`: low-poly rigs.
  - `src/renderer.js`: low-resolution PS1 rendering with vertex snapping.
  - `src/core/`: input, audio (synthesized sound plus the generated samples), utilities.
- `vendor/three.module.js`: three.js r160.
