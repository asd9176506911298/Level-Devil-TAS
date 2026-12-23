# Level Devil TAS (Steam version)
 
A frame-by-frame TAS tool for the **Steam version of Level Devil** (Defold engine). It records your inputs, lets you
pause, single-step, rewind and replay, and saves runs to a file. It is a [Frida](https://frida.re) script: **no game
files are modified** and nothing is written into the game except what Frida does in memory while the game is running.
 
It is a separate script from the [Level Devil Debug Menu](https://github.com/asd9176506911298/Level-Devil-DebugMenu)
and can run together with it.
 
> Tested with Level Devil 1.5.0 (Steam app 3242750) and Frida 17.32.1 on Windows. A game update can move the code
> the script hooks. If that happens the script prints `signature matched N place(s) - game updated?` and does nothing
> instead of crashing the game.
 
## Features
 
- **Record** every frame of input from the start of a level.
- **Pause / frame step** (hold the step key to repeat), **run while held**.
- **Rewind** 1 or 20 frames, then keep playing and the rest of the recording is overwritten.
- **Replay** a recording at normal speed, or **instantly** (fast-forward, then pause).
- **Save / load** runs to a small text file.
- Starts **paused at frame 0** after a restart, so you control the run from the very first frame.
- The in-game timers use a **fixed 1/60 s per logic frame** and reset on every restart/rewind, so the on-screen time
  always equals `frame / 60`.
- Does not touch your save data.
 
## Requirements
 
- Windows, Level Devil from Steam.
- `frida-inject.exe` (Frida 17.x, `frida-inject-17.x.x-windows-x86_64.exe.xz` from the
  [Frida releases](https://github.com/frida/frida/releases): extract it and rename it to `frida-inject.exe`).
- Antivirus note: some antivirus programs flag Frida. It is a legitimate tool, but you may need to add an exclusion.
 
## Setup
 
Put these files **in the Level Devil game folder** (next to `Level Devil.exe`):
 
| File | Purpose |
| --- | --- |
| `frida-inject.exe` | Frida injector |
| `LevelDevilTAS.js` | this TAS tool |
| `TAS.bat` | starts the game with the TAS tool only |
| `enable_debug.js`, `combine_scripts.ps1`, `DebugMenuTAS.bat` | optional, to run the Debug Menu **and** the TAS together |
 
`TAS.bat` (TAS only):
 
```bat
@echo off
cd /d "%~dp0"
if not exist "Level Devil.exe" (
  echo Put this .bat inside the Level Devil game folder.
  pause & exit /b 1
)
if not exist "frida-inject.exe" (
  echo frida-inject.exe is missing in the game folder.
  pause & exit /b 1
)
if not exist "LevelDevilTAS.js" (
  echo LevelDevilTAS.js is missing in the game folder.
  pause & exit /b 1
)
if not exist "steam_appid.txt" >steam_appid.txt echo 3242750
frida-inject.exe -f "Level Devil.exe" -s LevelDevilTAS.js
pause
```
 
`steam_appid.txt` is needed because the game is started by Frida instead of Steam. The `.bat` creates it if missing.
 
### Using it together with the Debug Menu
 
`frida-inject` loads only one script, so `combine_scripts.ps1` merges the scripts into `combined.js`
(each one is wrapped so they cannot interfere with each other, and a failure in one does not stop the other).
`DebugMenuTAS.bat` runs it before starting the game:
 
```bat
powershell -NoProfile -ExecutionPolicy Bypass -File combine_scripts.ps1
frida-inject.exe -f "Level Devil.exe" -s combined.js
```
 
## Hotkeys
 
Hotkeys only work while the **game window is focused**.
 
| Key | Action |
| --- | --- |
| **F9** | TAS on / off. Turning it on restarts the level and starts a new recording, paused at frame 0 |
| **F** | Restart the level and start a new recording (paused at frame 0) |
| **B** | Pause / resume |
| **H** | Advance exactly one frame (hold to repeat) |
| **G** | Run while held (when paused) |
| **Y** | Rewind 1 frame (press again while rewinding to go further back) |
| **U** | Rewind 20 frames (same) |
| **O** | Save the current recording to `LDTAS_last.tas` (and a timestamped copy) |
| **L** | Load `LDTAS_last.tas` and replay it |
| **I** | Load `LDTAS_last.tas` and replay it instantly, then pause on the last frame |
| **J** | Play the chain listed in `LDTAS_chain.txt` (see below) |
| **K** | Same, instantly |
 
The window title shows the state, e.g. `Level Devil [TAS REC PAUSED] frame 40/60`.
 
## How to use it
 
1. Run `TAS.bat`, wait for the game, click on the game window.
2. Open a level, press **F9**. The level restarts and waits at frame 0 (timer shows `00:00.000`).
3. Hold the keys you want for that frame and press **H** to advance one frame, or press **B** to run in real time
   and play normally while it records.
4. Made a mistake? Press **U** (20 frames) or **Y** (1 frame). The game goes back and waits paused at that frame.
   Continue stepping or press **B**: everything after that point is overwritten.
5. Press **O** to save. Press **L** or **I** later to replay it.
6. Press **F9** again to turn the TAS off and return the game to normal.
 
Saving after a rewind saves only the frames up to your current position.
 
## Configuration
 
Edit the `CFG` block at the top of `LevelDevilTAS.js`:
 
| Option | Default | Meaning |
| --- | --- | --- |
| `seed` | `1337` | `math.randomseed` value used at each restart. Keeps runs repeatable |
| `pauseAfterRestart` | `true` | Wait paused at frame 0 after F9 / F. `false` = start running immediately |
| `fixedDt` | `true` | Force every logic frame to `dt = 1/60` |
| `resetTimers` | `true` | Reset the in-game timers to 0 at every restart / rewind. `false` keeps the speedrun total |
| `fixAccum` | `true` | Pin the engine's frame accumulator so every logic frame behaves the same |
| `chainSettleFrames`, `chainTimeoutFrames` | `10`, `900` | Chain: frames to wait after the next level appears / give up after this many |
| `clockSkew` | `true` | Needed for fast rewind. `false` = rewind and instant replay run at normal speed |
| `skipRender` | `true` | Rewind / instant replay do not draw or present frames (about 2x faster again). `false` if you see any display problem |
| `stepRepeatDelay`, `stepRepeatEvery` | `20`, `3` | How the H key repeats while held |
| `debug` | `true` | Print a status line every ~2 seconds and the keys it sees |
| `profile` | `true` | After a rewind, print how long it took and where the time went. Set `false` to silence |
| `probe` | `false` | Diagnostics for fast-forward timing |
| `vk` | see file | Hotkey codes ([Windows virtual-key codes](https://learn.microsoft.com/windows/win32/inputdev/virtual-key-codes)) |
 
## Recording file format
 
Plain text, one line per input change:
 
```
LDTAS 1
seed 1337
frames 547
0 0000000040000000000000000000000000000000000000000000000000000000
40 0000000000000000000000000000000000000000000000000000000000000100
...
```
 
Several of these blocks after an `LDTAS 2` / `segments N` header form a chain file.
 
Each line is `frame_index` and the 32-byte keyboard state (hex) the engine reads from that frame on.
 
## How it works
 
The script hooks the game engine at a few points, found by byte signatures so they survive small changes:
 
- **Frame boundary**: `dmHID::Update` runs once per engine frame. The tool decides there whether this frame runs the
  game or not.
- **Pause / step**: the level lives in a collection proxy. Skipping `CompCollectionProxyUpdate` freezes the whole level
  while the engine keeps rendering.
- **Input**: the 32-byte keyboard state returned by `dmHID::GetKeyboardPacket` is recorded, or replaced while replaying.
- **Restart**: `math.randomseed(seed)` and the game's own `levelmanager.RESET_LEVEL()` are run in the game's Lua state.
- **Rewind** is *restart and replay* the first N-1 frames at high speed, then pause. It is deterministic, but it takes
  time proportional to the frame count (around 1300 frames per second on the test PC, about 22x real time: a 15 second
  recording rewinds in well under a second).
- **Fast-forward**: no frames are drawn or presented (the render script update and the buffer flip are skipped, so the
  screen simply holds the last picture), vsync is switched off, and the clock the engine's frame limiter spins on
  (`QueryPerformanceCounter`) is advanced one frame per replayed frame so the limiter does not wait.
- **Timers**: the speedrun and level timers add `dt` every update. The tool fixes `dt` to 1/60 and zeroes the timer
  tables at each restart.
 
## Known limitations
 
- **Hotkeys are also seen by the game.** If the game binds one of the keys (B, H, G, Y, U, F, O, L, I), pressing it will
  also reach the game. Change them in `CFG.vk` if that is a problem.
- **Random seed is fixed** while the TAS is on, so levels that use randomness will not play the same by hand as in a
  TAS recording.
- **Rewind restarts the current level.** It does not travel back across level changes.
- **Rewind is a fast replay, not a state snapshot.** A native process cannot be saved and restored safely like a
  web/WASM build, so rewinding restarts the level and replays the recorded inputs at high speed. Long recordings take
  proportionally longer (about 1 second per 20 seconds of recording).
- **Fast-forward skews the game clock forward** for the rest of the session. It does not affect the game logic (fixed
  1/60 steps) but real-time clocks, such as animation timers, jump ahead.
- **A game update can break it.** If a signature no longer matches, the script reports it and does nothing.
- **Speedrun rules.** Check the rules of the leaderboard you submit to. TAS runs are normally a separate category and
  tool-assisted runs must not be submitted as real-time runs.
 
## Troubleshooting
 
| Symptom | What to check |
| --- | --- |
| `Level Devil.exe` is not found | The `.bat` must be inside the game folder |
| `signature matched 0 place(s)` | The game was updated. Open an issue with your game version |
| Hotkeys do nothing | Click the game window first. The status line shows `focused=true` when it is focused |
| Game closes right after start | Set `clockSkew` to `false` and try again, then report the console output |
| Console shows `engine called glfwSwapInterval(1)` | Normal, from the engine at startup |
| Rewind runs at normal speed | `clockSkew` is `false` or its hook failed (look for `clock skew hook FAILED`) |
| Screen glitches or the game crashes during rewind | Set `skipRender` to `false` and report the console output |
| `skipRender hooks: ... NOT FOUND` | The game's `dmengine.pdb` is missing from the game folder; rewind still works, only slower |
 
## Full-game chain (per-level TAS -> full run)
 
Record each level separately, then play them back to back.
 
1. For each level: enter it, press `F9`/`F`, play it, press `B` at the end, press `O`, then rename `LDTAS_last.tas` (e.g. `L1.tas`, `L2.tas`, `L3.tas`).
2. Put the files next to the game and create `LDTAS_chain.txt`, one file name per line (`#` = comment):
   ```
   L1.tas
   L2.tas
   L3.tas
   ```
3. Turn the TAS on (`F9`), enter the **first level yourself**, then press **J** (normal speed) or **K** (instant). After each segment the tool waits for the next level to load, restarts it and plays the next file.
4. `B` cancels a running chain. The in-game timer is zeroed only at the start of the first segment, so it keeps counting across levels. After a chain, `Y`/`U` rewind only affects the last segment.
 
A combined `LDTAS_full.tas` (format `LDTAS 2`, several `LDTAS 1` blocks one after another) is written automatically; `L` / `I` can play it directly.
 
If it stops at `waiting for the next level` or prints `did not appear`, the next level was not detected: report the console output.
 
## Credits
 
- Idea and original web-version TAS: smartcube.
- Frida: <https://frida.re>.
 