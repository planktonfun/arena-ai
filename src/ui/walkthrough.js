// ============================================================
// walkthrough.js — the in-game walkthrough (title menu + pause menu)
//
// The same route as the written walkthrough, short enough to read in a
// panel, with the player's current next step pinned on top.
// ============================================================

/** what to do right now, wherever the player is in the story */
export function nextStepText(game) {
  if (!game?.running) return 'Choose NEW GAME to begin.';
  if (game.chapter?.active) return game.chapter.nextObjective();
  const st = game.prologue?.active ? game.prologue.stage : null;
  if (st === 'arrivals' || st === 'street') return 'Go into the SUDS &amp; SPIN LAUNDROMAT, the door under the cyan sign.';
  if (st === 'meeting' || st === 'wave' || st === 'escape') return 'Hold the laundromat. Shoot from the middle of the room; Wes covers you from the counter.';
  if (st === 'bridge' || st === 'town' || st === 'done') return 'Walk north off the bridge, up Front Street, into the COUNTY SHERIFF doors.';
  return game.objective || 'Follow the objective line in the top-right corner.';
}

export function walkthroughHtml(game) {
  return `<div class="wt">
  <p class="wt-next"><b>NEXT STEP</b><br>${nextStepText(game)}</p>
  <p class="wt-codes">CODES &nbsp; Marsh's locker <b>417</b> &nbsp;·&nbsp; Flood hatch <b>1937</b></p>

  <h3>Prologue</h3>
  <ol>
    <li><b>Route 9.</b> Handgun Ammo by the dumpster at the west end, a Green Herb by the crate at the east end. Enter the SUDS &amp; SPIN LAUNDROMAT.</li>
    <li><b>Laundromat.</b> Five zombies in three waves. Stay in the middle and shoot; Wes fires from the counter, so keep out of his line.</li>
    <li><b>Bridge.</b> The crash plays out. Walk north through the FRONT STREET door.</li>
    <li><b>Front Street.</b> Four zombies. Walk into the COUNTY SHERIFF doors at the north end.</li>
  </ol>

  <h3>Sheriff's Office</h3>
  <ol>
    <li><b>Front Desk.</b> Talk to Sgt. Pruitt (E). He turns afterwards: back off and shoot.</li>
    <li><b>East Hall.</b> LIEUTENANT'S DESK: <b>Records Key</b>. The FILING CABINET has shells and a Red Herb.</li>
    <li><b>Records Room</b> (West Hall). <b>Dispatch Key</b> at the far end of the middle aisle; the roster on the table gives Marsh's code, <b>417</b>.</li>
    <li><b>Detective Bureau</b> (alcove at the far end of the East Hall). MARSH'S LOCKER, code <b>417</b>: <b>Main Fuse</b> and <b>Pump Shotgun</b>.</li>
    <li><b>Dispatch</b> (West Hall). Use the <b>FIRE PANEL</b> under the red sign: it opens the Basement Stairs and the armory cage (Magnum Part A).</li>
    <li><b>Motor Pool</b> (Main Lobby, BASEMENT STAIRS). Wes joins you. Take the <b>Jerry Can</b> by the parked car, then use the <b>GENERATOR</b> in the corner.</li>
    <li><b>Holding Cells</b> (off the Motor Pool). <b>M.E. Keycard</b> just inside the door. With power on, the cells' EAST HALL door is a shortcut upstairs.</li>
    <li><b>Dispatch radio.</b> Use it now that the power is on: the escape route and the hatch code, <b>1937</b>.</li>
    <li><b>Medical Examiner</b> (Motor Pool, needs the keycard and power). Wes follows you in.</li>
  </ol>

  <h3>Final act</h3>
  <ul>
    <li>Take the First Aid Spray by the centrifuge and the items on the gurneys before you cross the room.</li>
    <li>The Sheriff bursts from the cold-chamber wall. Within about 3 m he slams; from 4 to 14 m he charges. Keep to medium range and dodge (Space) when he commits. About seven close shotgun blasts.</li>
    <li>Then type <b>1937</b> on the keypad beside the hatch and walk into the STORM CULVERT.</li>
  </ul>

  <h3>Stuck?</h3>
  <ul>
    <li>The objective line in the top-right corner always names the next step.</li>
    <li>Typewriters: Main Lobby, Photo Lab, Motor Pool. Bag full? Item boxes in the Main Lobby and Photo Lab.</li>
    <li>Died? RETRY ROOM keeps your items and progress.</li>
  </ul>
</div>`;
}
