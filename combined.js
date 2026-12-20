(function () { try {

'use strict';

// ========================================
// Level Devil - Dynamic LuaJIT Debug Patch
// ========================================

const MODULE_NAME = "Level Devil.exe";
const FUNCTION_NAME = "dm_luaL_loadbuffer";

const keptBuffers = [];
let targetAddr = null;

// ========================================
// 1. Function signature
// ========================================

// 你提供的 140220C50 函式特徵碼
// ? 代表 wildcard，不依賴固定位址或相對位移。

const LOADBUFFER_SIGNATURE =
    "4C 8B DC 49 89 5B ?? 57 48 81 EC ?? ?? ?? ?? " +
    "4D 85 C9 48 89 54 24 ?? 48 8D 05 ?? ?? ?? ?? " +
    "4C 89 44 24 ?? 49 89 43 ?? 4C 8D 44 24 ?? " +
    "48 8D 44 24 ?? 49 89 4B ?? 49 89 43 ?? " +
    "48 8B F9 48 8D 05 ?? ?? ?? ?? 49 0F 45 C1 " +
    "4C 8D 0D ?? ?? ?? ?? 49 89 43 ?? 33 D2 33 C0";

// ========================================
// 2. Locate module
// ========================================

const module = Process.findModuleByName(MODULE_NAME);

if (module === null) {
    throw new Error("Cannot find module: " + MODULE_NAME);
}

console.log("[+] Module: " + module.name);
console.log("[+] Base: " + module.base);
console.log("[+] Size: 0x" + module.size.toString(16));

// ========================================
// 3. Locate function
// ========================================

function findLoadBuffer() {

    // Method A: Debug symbols
    try {
        const symbols =
            DebugSymbol.findFunctionsMatching(FUNCTION_NAME);

        const valid = symbols.filter(addr =>
            addr.compare(module.base) >= 0 &&
            addr.compare(module.base.add(module.size)) < 0
        );

        if (valid.length === 1) {
            console.log("[+] Found through debug symbols");
            return valid[0];
        }

        if (valid.length > 1) {
            console.log("[!] Multiple symbol matches: " + valid.length);
        }
    } catch (e) {
        console.log("[-] Symbol lookup failed: " + e);
    }

    // Method B: Signature scan
    console.log("[*] Scanning function signature...");

    const matches = Memory.scanSync(
        module.base,
        module.size,
        LOADBUFFER_SIGNATURE
    );

    if (matches.length === 0) {
        throw new Error(
            "Signature not found. Game version may have changed."
        );
    }

    if (matches.length !== 1) {
        throw new Error(
            "Ambiguous signature: " + matches.length +
            " matches. Refusing to hook."
        );
    }

    console.log("[+] Found through signature scan");

    return matches[0].address;
}

targetAddr = findLoadBuffer();

console.log("[+] " + FUNCTION_NAME + " @ " + targetAddr);
console.log("[+] RVA: 0x" +
    targetAddr.sub(module.base).toString(16));

// ========================================
// 4. Patch LuaJIT bytecode
// ========================================

function patchGamemanagerBytecode(bytes) {

    // LuaJIT signature: ESC LJ
    if (
        bytes.length < 48 ||
        bytes[0] !== 0x1b ||
        bytes[1] !== 0x4c ||
        bytes[2] !== 0x4a
    ) {
        return false;
    }

    for (let i = 0; i <= bytes.length - 40; i++) {

        const opKpri = bytes[i];
        const opTsets = bytes[i + 4];

        if (opKpri === opTsets) continue;

        if (
            bytes[i + 8]  !== opKpri ||
            bytes[i + 16] !== opKpri ||
            bytes[i + 24] !== opKpri ||
            bytes[i + 32] !== opKpri
        ) continue;

        if (
            bytes[i + 12] !== opTsets ||
            bytes[i + 20] !== opTsets ||
            bytes[i + 28] !== opTsets ||
            bytes[i + 36] !== opTsets
        ) continue;

        // false, false, true, false, false
        if (
            bytes[i + 2]  === 1 &&
            bytes[i + 3]  === 0 &&
            bytes[i + 10] === 1 &&
            bytes[i + 11] === 0 &&
            bytes[i + 18] === 2 &&
            bytes[i + 19] === 0 &&
            bytes[i + 26] === 1 &&
            bytes[i + 27] === 0 &&
            bytes[i + 34] === 1 &&
            bytes[i + 35] === 0
        ) {

            const tbl = bytes[i + 7];

            if (
                bytes[i + 15] === tbl &&
                bytes[i + 23] === tbl &&
                bytes[i + 31] === tbl &&
                bytes[i + 39] === tbl &&
                bytes[i + 1] === bytes[i + 5] &&
                bytes[i + 9] === bytes[i + 13] &&
                bytes[i + 17] === bytes[i + 21] &&
                bytes[i + 25] === bytes[i + 29] &&
                bytes[i + 33] === bytes[i + 37]
            ) {

                console.log(
                    "[+] Found DEBUG_bypass_debug_check @ +0x" +
                    (i + 18).toString(16)
                );

                // true (2) -> false (1)
                bytes[i + 18] = 0x01;

                return true;
            }
        }
    }

    return false;
}

// ========================================
// 5. Hook dm_luaL_loadbuffer
// ========================================

Interceptor.attach(targetAddr, {

    onEnter(args) {

        try {

            // Windows x64:
            // RCX = lua_State
            // RDX = buffer
            // R8  = size
            // R9  = chunk name

            const namePtr = args[3];

            if (namePtr.isNull()) return;

            const name = namePtr.readUtf8String();

            if (!name || !name.includes("gamemanager")) {
                return;
            }

            const buffPtr = args[1];
            const sz = args[2].toUInt32();

            if (
                buffPtr.isNull() ||
                sz < 48 ||
                sz > 16 * 1024 * 1024
            ) {
                return;
            }

            console.log(
                "[*] Loading: " + name +
                " (size=" + sz + ")"
            );

            const raw = buffPtr.readByteArray(sz);
            const bytes = new Uint8Array(raw);

            if (!patchGamemanagerBytecode(bytes)) {
                console.log("[-] Pattern not matched");
                return;
            }

            // Allocate replacement buffer
            const newBuf = Memory.alloc(sz);

            newBuf.writeByteArray(bytes.buffer);

            // Keep allocation alive
            keptBuffers.push(newBuf);

            // Replace second argument (RDX)
            args[1] = newBuf;

            console.log(
                "[+] Patched gamemanager.DEBUG_bypass_debug_check = false"
            );

        } catch (e) {
            console.log("[-] Hook error: " + e);
        }
    }
});

console.log("[+] Debug patch installed");

} catch (e) { console.log('[enable_debug.js] failed: ' + e + (e.stack ? '\n' + e.stack : '')); } })();
(function () { try {
// Level Devil (Steam / Defold) TAS tool - Frida script
// Load together with enable_debug.js through combine_scripts.ps1 (separate files, one process).
//
// F9 toggles TAS mode. Keys (focus on the game window):
//   F restart level + new recording   B pause/unpause   H frame step (hold to repeat)
//   G run while held                  Y rewind 1        U rewind 20
//   O save to LDTAS_last.tas          L replay last     I instant replay (fast-forward, then pause)
(function () {
'use strict';

const CFG = {
    clockSkew: true,            // false = never touch QueryPerformanceCounter (fast-forward stays real-time)
    seed: 1337,                 // math.randomseed value used at every restart (makes runs repeatable)
    pauseAfterRestart: true,    // F9 / F restart the level and wait paused at frame 0; B resumes, H steps one frame
    fixedDt: true,              // force every logic frame to use dt = 1/60 (the in-game timers accumulate dt)
    resetTimers: true,          // set the in-game speedrun/level timers to 0 at every restart / rewind
    skipRender: true,           // fast-forward (rewind / instant replay) does not draw or present frames: much faster
    profile: true,              // after a rewind/fast-forward, print where the time went (logic vs. the rest)
    probe: false,               // true = print which wait APIs the main thread calls during fast-forward (diagnostics)
    stepRepeatDelay: 20,        // engine frames before H starts repeating
    stepRepeatEvery: 3,
    debug: true,                // prints a status line every ~2s while true
    showTitle: true,
    baseTitle: 'Level Devil',
    vk: { toggle: 0x78, pause: 0x42, step: 0x48, hold: 0x47, back1: 0x59, back20: 0x55,
          restart: 0x46, save: 0x4F, load: 0x4C, loadInstant: 0x49 }
};

// Signatures come from ida_recon.py output (Level Devil 1.5.0). rva is only a fast path.
const SIGS = {
    hidUpdate:   { rva: 0x19FCD0, sig: '40 53 57 48 81 EC 08 02 00 00 48 8B 05 ?? ?? ?? ?? 48 33 C4 48 89 84 24 ?? ?? ?? ?? 48 8B D9 48 89 B4 24 ?? ?? ?? ??' },
    getKbPacket: { rva: 0x182B00, sig: '48 85 D2 74 ?? 48 85 C9 74 ?? 83 79 28 00 7D ?? 0F 10 01 B0 01 0F 11 02 0F 10 49 10 0F 11 4A 10' },
    proxyUpdate: { rva: 0x1AEEA0, sig: '4C 8B DC 55 41 54 41 55 41 56 41 57 48 81 EC 80 00 00 00 4C 8B 71 10 45 33 E4 49 BD A3 8B 2E BA E8 A2 8B 2E' },
    loadBuffer:  { rva: 0x220C50, skip: 24, sig: '4C 8B DC 49 89 5B 08 57 48 81 EC F0 00 00 00 4D 85 C9 48 89 54 24 20 48 8D 05 ?? ?? ?? ?? 4C 89 44 24 28 49 89 43 98 4C 8D 44 24 30 48 8D 44 24 20 49 89 4B 90 49 89 43 A0 48 8B F9 48 8D 05 ?? ?? ?? ?? 49 0F 45 C1 4C 8D 0D ?? ?? ?? ?? 49 89 43 B8 33 D2 33 C0 49 89 43 C0 49 89 43 88 49 89 43 80' },
    loadString:  { rva: 0x220D00, sig: '48 89 5C 24 08 57 48 81 EC F0 00 00 00 48 8B F9 48 89 54 24 20 48 8B CA 48 8B DA E8 ?? ?? ?? ??' },
    pcall:       { rva: 0x10B3F0, sig: '48 89 5C 24 08 48 89 74 24 10 57 48 83 EC 20 48 8B 59 10 41 8B F0 4C 63 DA 4C 8B D1 0F B6 BB ?? ?? ?? ??' },
    swap:        { rva: 0x25E100, sig: '40 53 48 83 EC 20 83 3D ?? ?? ?? ?? 00 8B D9 75 ?? 33 D2 B9 01 00 01 00 48 83 C4 20 5B E9 ?? ?? ?? ??' }
};

function log(m) { console.log('[TAS] ' + m); }

const HEXT = [];
for (let i = 0; i < 256; i++) HEXT.push((i < 16 ? '0' : '') + i.toString(16));
function toHex(buf) {
    const u = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i++) s += HEXT[u[i]];
    return s;
}
function fromHex(h) {
    const u = new Uint8Array(h.length / 2);
    for (let i = 0; i < u.length; i++) u[i] = parseInt(h.substr(i * 2, 2), 16);
    return u.buffer;
}
const ZERO = new ArrayBuffer(32);
const ZERO_HEX = toHex(ZERO);

const S = {
    on: false, paused: false, mode: 'rec',        // mode: 'rec' | 'play'
    frame: 0, log: [], playIdx: 0, playStopAt: -1,
    ff: false, restartPending: false, stepReq: 0,
    held: null, live: null, seed: CFG.seed
};
let D = { run: true, packet: null, restart: false, count: false, executed: false };
let frameNo = 0;
const DBG = { step: 0, kb: 0, proxy: 0, focus: false, vkRaw: 0, user32: false };

/* ---------------- locating functions ---------------- */
const mod = Process.getModuleByName('Level Devil.exe');
const GAME_DIR = mod.path.substring(0, mod.path.lastIndexOf('\\'));
const execRanges = mod.enumerateRanges('r-x');

// spec.skip: ignore the first N bytes of the signature. Needed for functions another Frida script
// (enable_debug.js) has already hooked, because Interceptor overwrites the first bytes in memory.
function findFunc(name, spec) {
    const skip = spec.skip || 0;
    const sig = spec.sig.trim().split(/\s+/).slice(skip).join(' ');
    const len = sig.split(' ').length;
    try {
        const at = mod.base.add(spec.rva + skip);
        const m = Memory.scanSync(at, len, sig);
        if (m.length === 1 && m[0].address.equals(at)) return mod.base.add(spec.rva);
    } catch (e) { /* fall through to full scan */ }
    const found = [];
    for (const r of execRanges) {
        try { for (const m of Memory.scanSync(r.base, r.size, sig)) found.push(m.address); } catch (e) { /* skip */ }
    }
    if (found.length !== 1) throw new Error(name + ': signature matched ' + found.length + ' place(s) - game updated?');
    return found[0].sub(skip);
}

/* ---------------- Lua bridge ---------------- */
let L = null, luaLoadString = null, luaPcall = null, luaSetTop = null;

function runLua(src) {
    if (!L) { log('no lua_State captured yet'); return false; }
    const wrapped = 'local ok, err = pcall(function()\n' + src + '\nend)\n' +
                    "if not ok then print('[TAS] lua error: ' .. tostring(err)) end";
    const s = Memory.allocUtf8String(wrapped);
    const r = luaLoadString(L, s);
    if (r !== 0) { log('luaL_loadstring failed: ' + r); popLua(); return false; }
    const p = luaPcall(L, 0, 0, 0);
    if (p !== 0) { log('lua_pcall failed: ' + p); popLua(); return false; }
    return true;
}
function popLua() {
    try {
        if (!luaSetTop) {
            const a = DebugSymbol.findFunctionsMatching('dm_lua_settop');
            if (a.length === 1) luaSetTop = new NativeFunction(a[0], 'void', ['pointer', 'int']);
        }
        if (luaSetTop) luaSetTop(L, -2);
    } catch (e) { /* best effort */ }
}
// The speedrun/timer GUI scripts keep their state in tables found in the Lua registry (fields elapsed/running/_last_ms),
// the same tables the LiveSplit autosplitter reads. RESET_LEVEL does not touch them, so we zero them ourselves.
const RESET_TIMERS_LUA = "\npcall(function()\n" +
    "  for _, v in pairs(debug.getregistry()) do\n" +
    "    if type(v) == 'table' and rawget(v, 'elapsed') ~= nil and rawget(v, 'running') ~= nil and rawget(v, '_last_ms') ~= nil then\n" +
    "      v.elapsed = 0; v._last_ms = -1\n" +
    "    end\n" +
    "  end\n" +
    "end)";
function doRestart() {
    runLua('math.randomseed(' + (S.seed | 0) + ")\nrequire('_modules.levelmanager').RESET_LEVEL()" + (CFG.resetTimers ? RESET_TIMERS_LUA : ''));
}

// Engine UpdateContext (params->m_UpdateContext): the dt float is not at offset 0 (offset 0 reads 1.0 = time scale),
// so find the first float in the first 32 bytes that looks like a frame time, then force it to 1/60 every logic frame.
const DT = { reads: 0, fixed: 0, warned: false, idx: -1 };
function fixDt(params) {
    try {
        const uc = params.add(8).readPointer();
        if (uc.isNull()) return;
        if (DT.idx < 0) {
            const fl = [];
            for (let i = 0; i < 8; i++) fl.push(uc.add(i * 4).readFloat());
            if (DT.reads++ < 3) log('UpdateContext floats = ' + JSON.stringify(fl.map(function (x) { return +x.toFixed(5); })));
            let found = -1;
            for (let i = 0; i < 8; i++) if (fl[i] > 0.004 && fl[i] < 0.2) { found = i; break; }
            if (found < 0) {
                if (!DT.warned) { DT.warned = true; log('no dt-like float in UpdateContext yet (will keep trying)'); }
                return;
            }
            DT.idx = found;
            log('dt found at UpdateContext+' + (found * 4) + ' = ' + fl[found]);
        }
        const q = uc.add(DT.idx * 4), dt = q.readFloat();
        if (!(dt > 0.004 && dt < 0.2)) return;
        if (Math.abs(dt - 1 / 60) > 1e-6) {
            q.writeFloat(1 / 60);
            if (DT.fixed++ < 3) log('dt ' + dt + ' -> ' + (1 / 60));
        }
    } catch (e) {
        if (!DT.warned) { DT.warned = true; log('fixDt failed: ' + e); }
    }
}

/* ---------------- OS helpers (hotkeys, title, vsync) ---------------- */
let U = null, glfwSwap = null, hwnd = null, lastTitle = null;
function user32() {
    if (U) return U;
    const m = Process.findModuleByName('user32.dll');
    if (!m) return null;
    const f = function (n, r, a) { return new NativeFunction(m.getExportByName(n), r, a); };
    U = { key: f('GetAsyncKeyState', 'int', ['int']), fg: f('GetForegroundWindow', 'pointer', []),
          tid: f('GetWindowThreadProcessId', 'uint', ['pointer', 'pointer']),
          title: f('SetWindowTextW', 'int', ['pointer', 'pointer']), pidBuf: Memory.alloc(4) };
    return U;
}
function gameFocused() {
    const u = user32();
    if (!u) return false;
    const h = u.fg();
    if (h.isNull()) return false;
    u.tid(h, u.pidBuf);
    if (u.pidBuf.readU32() !== Process.id) return false;
    hwnd = h;
    return true;
}
let ourSwap = false;
function setSwap(v) {
    try { if (glfwSwap) { ourSwap = true; glfwSwap(v); ourSwap = false; } }
    catch (e) { ourSwap = false; log('glfwSwapInterval(' + v + ') failed: ' + e); }
}

const prevDown = {};
let stepHeld = 0;
function sample() {
    const out = {};
    const focused = gameFocused();
    DBG.focus = focused; DBG.user32 = !!U;
    if (U) DBG.vkRaw = U.key(CFG.vk.toggle);
    for (const k in CFG.vk) {
        const d = focused && (user32().key(CFG.vk[k]) & 0x8000) !== 0;
        out[k] = { down: d, pressed: d && !prevDown[k] };
        if (CFG.debug && out[k].pressed) log('key pressed: ' + k);
        prevDown[k] = d;
    }
    return out;
}

/* ---------------- state machine ---------------- */
function startRecording() {
    S.mode = 'rec'; S.log = []; S.playIdx = 0; S.playStopAt = -1; S.ff = false;
    S.restartPending = true; S.paused = CFG.pauseAfterRestart; S.stepReq = 0; S.seed = CFG.seed;
}
let ffT0 = 0;
const PROF = { proxyMs: 0, sym: false };
function profileReport(frames, totalMs) {
    if (!CFG.profile) return;
    log('profile: ' + frames + ' frames, total ' + totalMs + ' ms (' + (totalMs / Math.max(1, frames)).toFixed(2) + ' ms/frame); ' +
        'level logic (CompCollectionProxyUpdate) ' + PROF.proxyMs + ' ms = ' + (PROF.proxyMs / Math.max(1, frames)).toFixed(2) +
        ' ms/frame; everything else ' + (totalMs - PROF.proxyMs) + ' ms');
    PROF.proxyMs = 0;
    if (PROF.sym) return;
    PROF.sym = true;
    try {   // are PDB symbols usable in-process? which render/flip functions exist?
        ['*dmGameObject*Render*', '*dmEngine*StepFrame*', '*dmSound*Update*', '*dmGui*Render*'].forEach(function (pat) {
            const a = DebugSymbol.findFunctionsMatching(pat).slice(0, 6);
            log('symbols ' + pat + ': ' + (a.length ? a.map(function (x) { return DebugSymbol.fromAddress(x).name + ' +0x' + x.sub(mod.base).toString(16); }).join(' | ') : '(none)'));
        });
    } catch (e) { log('symbol lookup failed: ' + e); }
}
let probeReport = function () {};   // replaced below once the probes are installed
function startPlayback(instant) {
    S.mode = 'play'; S.playIdx = 0; S.playStopAt = instant ? S.log.length : -1;
    S.ff = !!instant; S.restartPending = true; S.paused = false; S.stepReq = 0;
    if (instant) { ffT0 = Date.now(); setSwap(0); }
}
function rewind(n) {
    const t = Math.max(0, S.frame - n);
    S.mode = 'play'; S.playIdx = 0; S.playStopAt = t; S.ff = true;
    S.restartPending = true; S.paused = false; S.stepReq = 0;
    ffT0 = Date.now(); setSwap(0);
    log('rewind to frame ' + t + ' (of ' + S.log.length + ')');
}
function finishPlay() {
    // the recorded "future" is kept; it is only overwritten once a new frame is recorded
    if (S.ff && ffT0) { const ms = Date.now() - ffT0; log('fast-forward: ' + S.playIdx + ' frames in ' + ms + ' ms'); profileReport(S.playIdx, ms); probeReport(); }
    ffT0 = 0;
    S.mode = 'rec'; S.paused = true; S.ff = false; S.playStopAt = -1; S.frame = S.playIdx;
    setSwap(1);
}
function playEnded() {
    return S.mode === 'play' && (S.playIdx >= S.log.length || (S.playStopAt >= 0 && S.playIdx >= S.playStopAt));
}
function toggle() {
    S.on = !S.on;
    if (S.on) { startRecording(); log('TAS ON (recording from the restart)'); }
    else { S.ff = false; setSwap(1); setTitle(CFG.baseTitle); lastTitle = null; log('TAS OFF'); }
}

let mainTid = -1;
function frameBegin(inner) {
    mainTid = Process.getCurrentThreadId();
    if (S.ff) skewClock();
    D = { run: true, packet: null, restart: false, count: false, executed: false };
    frameNo++;
    S.live = null;
    const k = inner ? null : sample();
    if (CFG.debug && !inner && (frameNo % 120) === 0)
        log('alive: step=' + DBG.step + ' kbPacket=' + DBG.kb + ' proxyUpdate=' + DBG.proxy + ' user32=' + DBG.user32 + ' focused=' + DBG.focus + ' F9raw=0x' + (DBG.vkRaw & 0xffff).toString(16) + ' on=' + S.on);
    if (k && k.toggle.pressed) toggle();
    if (!S.on) return;
    if (k) handleKeys(k);

    if (S.restartPending) {
        S.restartPending = false;
        doRestart();
        D.restart = true; D.packet = ZERO;
        S.frame = 0; S.playIdx = 0; S.held = ZERO;
        return;
    }
    if (playEnded()) finishPlay();

    const holding = !!(k && k.hold.down);
    const paused = S.paused && !holding;
    if (paused && S.stepReq <= 0) { D.run = false; D.packet = S.held || ZERO; return; }
    if (paused) S.stepReq--;
    D.count = true;
    D.packet = (S.mode === 'play') ? fromHex(S.log[S.playIdx]) : null;
}

function onExecuted() {
    if (D.executed) return;
    D.executed = true;
    if (D.restart || !D.count) return;
    if (S.mode === 'play') {
        S.held = D.packet; S.playIdx++; S.frame = S.playIdx;
        if (playEnded()) finishPlay();
    } else {
        const pk = S.live || S.held || ZERO;
        S.log.length = S.frame;            // drop any rewound-over future
        S.log.push(toHex(pk)); S.held = pk; S.frame = S.log.length;
    }
}

function handleKeys(k) {
    if (S.ff) { if (k.pause.pressed) { S.playStopAt = S.playIdx; finishPlay(); log('fast-forward cancelled'); } return; }
    if (k.restart.pressed) { startRecording(); return; }
    if (k.pause.pressed) { S.paused = !S.paused; S.stepReq = 0; }
    if (k.step.down) {
        stepHeld++;
        const fire = k.step.pressed || (stepHeld > CFG.stepRepeatDelay && (stepHeld % CFG.stepRepeatEvery) === 0);
        if (fire) { if (!S.paused) S.paused = true; else S.stepReq = 1; }
    } else stepHeld = 0;
    if (k.back1.pressed) rewind(1);
    else if (k.back20.pressed) rewind(20);
    if (k.save.pressed) saveTas();
    if (k.load.pressed && loadTas()) startPlayback(false);
    if (k.loadInstant.pressed && loadTas()) startPlayback(true);
}

/* ---------------- save / load ---------------- */
function exportText() {
    // While recording, a rewind discards the "future": only the frames up to the current position are saved.
    // While replaying a file (L), the whole log is saved.
    const n = (S.mode === 'rec') ? Math.min(S.frame, S.log.length) : S.log.length;
    const lines = ['LDTAS 1', 'seed ' + S.seed, 'frames ' + n];
    let prev = ZERO_HEX;
    for (let i = 0; i < n; i++) if (S.log[i] !== prev) { lines.push(i + ' ' + S.log[i]); prev = S.log[i]; }
    return lines.join('\n') + '\n';
}
function importText(text) {
    const lines = text.split(/\r?\n/).filter(function (l) { return l.length; });
    if (lines[0] !== 'LDTAS 1') throw new Error('not an LDTAS 1 file');
    const seed = parseInt(lines[1].split(' ')[1], 10);
    const n = parseInt(lines[2].split(' ')[1], 10);
    const log = new Array(n);
    let cur = ZERO_HEX, next = 3;
    for (let i = 0; i < n; i++) {
        if (next < lines.length) {
            const p = lines[next].split(' ');
            if (parseInt(p[0], 10) === i) { cur = p[1]; next++; }
        }
        log[i] = cur;
    }
    return { seed: seed, log: log };
}
function stamp() {
    const d = new Date(), p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}
function saveTas() {
    try {
        const t = exportText();
        File.writeAllText(GAME_DIR + '\\LDTAS_last.tas', t);
        File.writeAllText(GAME_DIR + '\\LDTAS_' + stamp() + '.tas', t);
        log('saved ' + t.split('\n')[2].split(' ')[1] + ' frames -> LDTAS_last.tas');
    } catch (e) { log('save failed: ' + e); }
}
function loadTas() {
    try {
        const r = importText(File.readAllText(GAME_DIR + '\\LDTAS_last.tas'));
        S.log = r.log; S.seed = r.seed;
        log('loaded ' + r.log.length + ' frames (seed ' + r.seed + ')');
        return true;
    } catch (e) { log('load failed: ' + e); return false; }
}

/* ---------------- window title ---------------- */
function setTitle(text) {
    const u = user32();
    if (!u || !hwnd) return;
    try { u.title(hwnd, Memory.allocUtf16String(text)); } catch (e) { /* ignore */ }
}
function updateTitle() {
    if (!CFG.showTitle || !S.on || (frameNo % 4) !== 0) return;
    const t = CFG.baseTitle + ' [TAS ' + (S.mode === 'play' ? 'PLAY' : 'REC') + (S.paused ? ' PAUSED' : '') +
              (S.ff ? ' FF' : '') + '] frame ' + S.frame + '/' + S.log.length;
    if (t !== lastTitle) { lastTitle = t; setTitle(t); }
}

/* ---------------- install hooks ---------------- */
// Lua errors on Win64 are SEH exceptions the engine handles itself. Frida's default ('steal') would
// swallow them inside a NativeFunction call and report "system error", breaking the game.
const PROPAGATE = { exceptions: 'propagate' };
const A = {};
for (const name in SIGS) A[name] = findFunc(name, SIGS[name]);   // throws before hooking anything if one is missing

luaLoadString = new NativeFunction(A.loadString, 'int', ['pointer', 'pointer'], PROPAGATE);
luaPcall = new NativeFunction(A.pcall, 'int', ['pointer', 'int', 'int', 'int'], PROPAGATE);
glfwSwap = new NativeFunction(A.swap, 'void', ['int'], PROPAGATE);
const proxyOrig = new NativeFunction(A.proxyUpdate, 'int', ['pointer', 'pointer'], PROPAGATE);

Interceptor.attach(A.loadBuffer, { onEnter: function (args) { if (!L) { L = args[0]; log('captured lua_State'); } } });
// fallback if the script was attached after the game had already loaded its scripts
Interceptor.attach(A.pcall, { onEnter: function (args) { if (!L) { L = args[0]; log('captured lua_State (pcall)'); } } });

// dmHID::Update runs exactly once per engine frame, before input is read -> our frame boundary.
Interceptor.attach(A.hidUpdate, {
    onEnter: function () {
        if (!DBG.step) log('first dmHID::Update call (frame hook works)');
        DBG.step++;
        frameBegin(false);
        updateTitle();
    }
});

// Real keyboard state is recorded here; during replay/pause the packet is overwritten (32 bytes).
Interceptor.attach(A.getKbPacket, {
    onEnter: function (args) { this.out = args[1]; },
    onLeave: function (ret) {
        if ((ret.toInt32() & 0xff) === 0 || this.out.isNull()) return;
        if (!DBG.kb) log('first GetKeyboardPacket call');
        DBG.kb++;
        S.live = this.out.readByteArray(32);
        if (S.on && D.packet) this.out.writeByteArray(D.packet);
    }
});

// Pausing = skipping the collection-proxy update, which freezes the whole level world.
Interceptor.replace(A.proxyUpdate, new NativeCallback(function (params, result) {
    if (!DBG.proxy) log('first CompCollectionProxyUpdate call');
    DBG.proxy++;
    if (S.on && !D.run) return 0;
    if (S.on && D.run && CFG.fixedDt) fixDt(params);
    const t0 = S.ff ? Date.now() : 0;
    const r = proxyOrig(params, result);
    if (t0) PROF.proxyMs += Date.now() - t0;
    if (S.on && D.run) onExecuted();
    return r;
}, 'int', ['pointer', 'pointer']));

// Does the engine itself re-set the swap interval? (ignore our own calls)
Interceptor.attach(A.swap, { onEnter: function (args) {
    if (ourSwap) return;
    if (!DBG.swapSeen || DBG.swapSeen < 5) { DBG.swapSeen = (DBG.swapSeen || 0) + 1; log('engine called glfwSwapInterval(' + args[0].toInt32() + ')'); }
} });

// Fast-forward does not need pictures: skip the render script (all draw calls) and the buffer flip while S.ff.
// Symbols come from the PDB that ships next to the game exe (resolved in-process by name).
function symAddr(name) {
    try { const a = DebugSymbol.findFunctionsMatching(name); return a.length === 1 ? a[0] : null; } catch (e) { return null; }
}
if (CFG.skipRender) {
    try {
        const rs = symAddr('dmRender::UpdateRenderScriptInstance'), fl = symAddr('dmGraphics::Flip');
        if (rs) {
            const rsOrig = new NativeFunction(rs, 'int', ['pointer', 'pointer', 'pointer', 'pointer'], PROPAGATE);
            Interceptor.replace(rs, new NativeCallback(function (a, b, c, d) {
                if (S.ff) return 1;          // RENDER_SCRIPT_RESULT_OK
                return rsOrig(a, b, c, d);
            }, 'int', ['pointer', 'pointer', 'pointer', 'pointer']));
        }
        if (fl) {
            const flOrig = new NativeFunction(fl, 'void', ['pointer'], PROPAGATE);
            Interceptor.replace(fl, new NativeCallback(function (ctx) {
                if (S.ff) return;
                flOrig(ctx);
            }, 'void', ['pointer']));
        }
        log('skipRender hooks: renderScript=' + (rs ? 'ok' : 'NOT FOUND') + ' flip=' + (fl ? 'ok' : 'NOT FOUND'));
    } catch (e) { log('skipRender hooks FAILED: ' + e); }
}

// While fast-forwarding, skip main-thread sleeps (the engine's own frame limiter, if it sleeps).
['Sleep', 'SleepEx'].forEach(function (n) {
    try {
        const a = Process.getModuleByName('kernel32.dll').getExportByName(n);
        Interceptor.attach(a, { onEnter: function (args) {
            if (S.ff && this.threadId === mainTid) args[0] = ptr(0);
        } });
    } catch (e) { log('Sleep hook ' + n + ' failed: ' + e); }
});

// The engine's frame limiter spins on QueryPerformanceCounter until 1/60 s has passed. While fast-forwarding
// we advance the clock it sees by one frame time per fast-forward frame, so the spin ends immediately.
// The skew is applied to every thread, always (never removed), so time stays monotonic and consistent.
var clockSkew = 0, skewStep = 0, skewMem = null;
try {
    if (CFG.clockSkew === false) throw new Error('disabled in CFG');
    const k32 = Process.getModuleByName('kernel32.dll');
    const qpc = k32.getExportByName('QueryPerformanceCounter');
    const freqBuf = Memory.alloc(8);
    new NativeFunction(k32.getExportByName('QueryPerformanceFrequency'), 'int', ['pointer'])(freqBuf);
    skewStep = Math.round(Number(freqBuf.readS64()) / 60);
    skewMem = true;
    // Plain JS attach (the same kind of hook the probe used safely). Does nothing until the first fast-forward.
    Interceptor.attach(qpc, {
        onEnter: function (args) { if (clockSkew !== 0) this.p = args[0]; },
        onLeave: function (ret) {
            const p = this.p;
            if (!p || p.isNull() || ret.toInt32() === 0) return;
            const v = p.add(4).readS32() * 4294967296 + p.readU32() + clockSkew;
            p.writeU32(v % 4294967296);
            p.add(4).writeS32(Math.floor(v / 4294967296));
        }
    });
    log('clock skew hook installed (freq/60 = ' + skewStep + ')');
} catch (e) { log('clock skew hook FAILED: ' + e); skewMem = null; }
function skewClock() {
    if (!skewMem) return;
    clockSkew += skewStep;
}

// Probe: which timing/wait APIs does the main thread call while fast-forwarding? (diagnostic only)
const P = { n: {}, bt: {}, arg: {} };
function probe(modName, fn, wantBt) {
    try {
        const m = Process.findModuleByName(modName);
        if (!m) return;
        const a = m.findExportByName(fn);
        if (!a) return;
        Interceptor.attach(a, { onEnter: function (args) {
            if (!S.ff || this.threadId !== mainTid) return;
            P.n[fn] = (P.n[fn] || 0) + 1;
            if (fn === 'Sleep' || fn === 'SleepEx' || fn.indexOf('Wait') >= 0) P.arg[fn] = (P.arg[fn] || 0) + (fn === 'WaitForSingleObject' ? args[1].toUInt32() : args[0].toUInt32());
            if (wantBt && !P.bt[fn]) {
                try {
                    P.bt[fn] = Thread.backtrace(this.context, Backtracer.ACCURATE).slice(0, 6)
                        .map(function (x) { return '+0x' + x.sub(mod.base).toString(16); }).join(' ');
                } catch (e) { P.bt[fn] = 'bt failed'; }
            }
        } });
    } catch (e) { /* module/function not present */ }
}
[['kernel32.dll', 'Sleep', 1], ['kernel32.dll', 'SleepEx', 1], ['kernel32.dll', 'WaitForSingleObject', 1],
 ['kernel32.dll', 'WaitForSingleObjectEx', 1], ['kernel32.dll', 'WaitForMultipleObjects', 1],
 ['kernel32.dll', 'WaitForMultipleObjectsEx', 1], ['kernel32.dll', 'SwitchToThread', 1],
 ['ntdll.dll', 'NtDelayExecution', 1],
 ['user32.dll', 'MsgWaitForMultipleObjectsEx', 1], ['gdi32.dll', 'SwapBuffers', 1],
 ['dwmapi.dll', 'DwmFlush', 1], ['winmm.dll', 'timeBeginPeriod', 1]
].forEach(function (x) { if (CFG.probe) probe(x[0], x[1], x[2]); });
probeReport = function () {
    if (!CFG.probe) return;
    const parts = [];
    for (const k in P.n) parts.push(k + '=' + P.n[k] + (P.arg[k] !== undefined ? '(arg sum ' + P.arg[k] + ')' : ''));
    log('main-thread calls during fast-forward: ' + (parts.join(' ') || '(none)'));
    for (const k in P.bt) log('  first ' + k + ' from ' + P.bt[k]);
    P.n = {}; P.bt = {}; P.arg = {};
};

log('installed. F9 = TAS on/off (F restart, B pause, H step, G hold-run, Y/U rewind, O save, L replay, I instant)');
})();

} catch (e) { console.log('[LevelDevilTAS.js] failed: ' + e + (e.stack ? '\n' + e.stack : '')); } })();
