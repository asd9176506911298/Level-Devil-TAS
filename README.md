# Level-Devil-TAS

A Tool-Assisted Speedrun (TAS) tool for **Level Devil**, featuring frame-by-frame input recording, frame advance, rewinding, and deterministic replay.

## 🚀 Setup & Launch

1. Make sure `frida-inject.exe` is placed in the **game root directory** (alongside the game executable).
2. Run one of the following batch files to launch the tool:
   - **`DebugMenuTAS.bat`** — Launches **DebugMenu + TAS**.
   - **`TAS.bat`** — Launches **TAS only**.

## 🎮 Basic Usage (Hotkeys)

> **Note:** The game window must be in focus for these hotkeys to work.

| Key | Action | Description |
| :--- | :--- | :--- |
| **`F9`** | **Toggle TAS Mode** | Starts TAS mode, restarts the level, and begins recording. The window title will change to **`[TAS REC]`**. Press `F9` again to exit TAS mode and return the game to normal. |
| **Game Keys** | **Normal Play** | While recording, your keyboard inputs are captured every single frame. |
| **`B`** | **Pause / Resume** | Freezes or unfreezes the entire level. |
| **`H`** | **Frame Advance** | While paused, tap to advance 1 frame, or hold to advance continuously. To register an input on a specific frame, **hold the movement/jump key first, then press `H`**. |
| **`G`** | **Run While Held** | Runs the game continuously while held down; pauses immediately upon release. |
| **`Y` / `U`** | **Rewind (1 / 20 frames)** | Rewinds 1 frame (`Y`) or 20 frames (`U`). This restarts the level and replays up to that target frame. Recording resumes from there, overwriting any subsequent inputs. |
| **`F`** | **Reset Recording** | Discards the current recording and restarts the level from frame 0. |
| **`O`** | **Save TAS** | Saves the current recording to `LDTAS_last.tas` in the game directory. |
| **`L`** | **Real-Time Replay** | Loads `LDTAS_last.tas` and plays it back in real time. |
| **`I`** | **Instant Replay** | Loads `LDTAS_last.tas` and replays it at maximum speed (disables VSync for acceleration). |

## 💡 Typical Workflow

1. Press **`F9`** to enter TAS mode.
2. Play normally until you reach a difficult section.
3. Press **`B`** to pause the game.
4. Use **`H`** to step through frame by frame while holding your desired game inputs.
5. If you make a mistake, press **`Y`** or **`U`** to rewind and try again.
6. Once you clear the level, press **`O`** to save your run to `LDTAS_last.tas`.

## ⚠️ Notes for Players

- **Key Conflicts:** Hotkeys (`B`, `H`, `G`, `Y`, `U`, `F`, `O`, `L`, `I`) may still be passed through to the game. If any of these keys are bound to in-game actions, they may trigger unintended behavior. Please open an issue if you run into conflicts so the keybindings can be adjusted.
- **Fixed RNG Seed:** When TAS mode is active, the random seed is locked to **`1337`**. Levels with randomized elements will behave differently in normal manual play compared to TAS playback.

---

## 🛠️ For Developers

> **Note:** Regular users do not need to read or run anything in this section.

- **`combine_scripts.ps1`**: A PowerShell script that combines `enable_debug.js` and `LevelDevilTAS.js` into `combined.js`, which is used by `DebugMenuTAS.bat` (DebugMenu + TAS). Run this script whenever you modify either source file and want to rebuild `combined.js`.
