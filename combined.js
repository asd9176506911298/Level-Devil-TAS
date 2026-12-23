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
//   J play LDTAS_chain.txt (one saved level run after another)   K the same, instantly
(function () {
'use strict';

const CFG = {
    clockSkew: true,            // false = never touch QueryPerformanceCounter (fast-forward stays real-time)
    seed: 1337,                 // math.randomseed value used at every restart (makes runs repeatable)
    pauseAfterRestart: true,    // F9 / F restart the level and wait paused at frame 0; B resumes, H steps one frame
    fixedDt: true,              // force every logic frame to use dt = 1/60 (the in-game timers accumulate dt)
    resetTimers: true,          // set the in-game speedrun/level timers to 0 at every restart / rewind
    chainSettleFrames: 10,      // chain playback: frames to wait after the next level appears before restarting it
    chainTimeoutFrames: 900,    // chain playback: give up if the next level does not appear within this many frames
    fixAccum: true,             // force exactly one fixed_update (physics/player movement) step per logic frame
    skipRender: true,           // fast-forward (rewind / instant replay) does not draw or present frames: much faster
    profile: true,              // after a rewind/fast-forward, print where the time went (logic vs. the rest)
    probe: false,               // true = print which wait APIs the main thread calls during fast-forward (diagnostics)
    stepRepeatDelay: 20,        // engine frames before H starts repeating
    stepRepeatEvery: 3,
    debug: true,                // prints a status line every ~2s while true
    showTitle: true,
    baseTitle: 'Level Devil',
    vk: { toggle: 0x78, pause: 0x42, step: 0x48, hold: 0x47, back1: 0x59, back20: 0x55,
          restart: 0x46, save: 0x4F, load: 0x4C, loadInstant: 0x49, chain: 0x4A, chainInstant: 0x4B }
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
var lastHex = null, lastBuf = null;
function packetFor(h) { if (h === lastHex) return lastBuf; lastHex = h; lastBuf = fromHex(h); return lastBuf; }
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
    chain: false, segs: null, segIdx: 0, waitFrames: 0, readySince: -1, nextLevelId: '',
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
var luaToLString = null;
// Runs `src` (a function body ending in `return <value>`) and gives back tostring(value), or null on failure.
function evalLua(src) {
    if (!L) return null;
    const wrapped = 'local ok, r = pcall(function()\n' + src + '\nend)\nreturn ok and tostring(r) or ("ERR " .. tostring(r))';
    if (luaLoadString(L, Memory.allocUtf8String(wrapped)) !== 0) { popLua(); return null; }
    if (luaPcall(L, 0, 1, 0) !== 0) { popLua(); return null; }
    let out = null;
    try {
        if (!luaToLString) {
            const a = DebugSymbol.findFunctionsMatching('dm_lua_tolstring');
            if (a.length === 1) luaToLString = new NativeFunction(a[0], 'pointer', ['pointer', 'int', 'pointer'], PROPAGATE);
        }
        if (luaToLString) { const q = luaToLString(L, -1, ptr(0)); if (!q.isNull()) out = q.readUtf8String(); }
    } catch (e) { out = null; }
    popLua();
    return out;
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
function doRestart(keepTimers) {
    runLua('math.randomseed(' + (S.seed | 0) + ")\nrequire('_modules.levelmanager').RESET_LEVEL()" + (CFG.resetTimers && !keepTimers ? RESET_TIMERS_LUA : ''));
}
// Chain playback: the hero entry created when a level initialises is the "this level is new" marker.
const LEVEL_PROBE_LUA = "local gm = require('_modules.gamemanager')\nlocal lm = require('_modules.levelmanager')\n" +
    "local h = lm.heroes and lm.heroes[1]\n" +
    "if h and (h.object or h.script) and not rawget(h, '_tas_seen') then\n" +
    "  h._tas_seen = true\n" +
    "  local c = gm.currentlevel\n" +
    "  return 'new ' .. tostring(c.chapter) .. '-' .. tostring(c.portal) .. '-' .. tostring(c.level)\n" +
    "end\nreturn 'no'";
const MARK_SEEN_LUA = "local lm = require('_modules.levelmanager')\nlocal h = lm.heroes and lm.heroes[1]\nif h then h._tas_seen = true end";

// Engine UpdateContext (params->m_UpdateContext): the dt float is not at offset 0 (offset 0 reads 1.0 = time scale),
// so find the first float in the first 32 bytes that looks like a frame time, then force it to 1/60 every logic frame.
const DT = { reads: 0, fixed: 0, warned: false, idx: -1 };
// The player moves in fixed_update, which the engine runs 0..N times per update depending on an accumulated-time
// value (the float after dt in UpdateContext). Real frame jitter (and fast-forward) changes that count, so a replay
// could drift ahead of the recording. We pin the accumulator so every logic frame runs the same number of steps.
var FX = { calls: 0, inProxy: false, hist: { live: {}, ff: {} } };
function fxTally() { const h = S.ff ? FX.hist.ff : FX.hist.live; h[FX.calls] = (h[FX.calls] || 0) + 1; }
function fxHist(k) { return JSON.stringify(FX.hist[k]); }
function fixAccum(params) {
    if (!CFG.fixAccum || DT.idx < 0) return;
    try {
        const q = params.add(8).readPointer().add((DT.idx + 1) * 4);
        const a = q.readFloat();
        if (a >= 0 && a < 0.05) q.writeFloat(0.0001);
    } catch (e) { /* ignore */ }
}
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
    S.mode = 'rec'; S.log = []; S.playIdx = 0; S.playStopAt = -1; S.ff = false; S.chain = false;
    S.restartPending = true; S.paused = CFG.pauseAfterRestart; S.stepReq = 0; S.seed = CFG.seed;
}
let ffT0 = 0;
var PROF = { proxyMs: 0, hidMs: 0, qpc: 0, sym: false };
function profileReport(frames, totalMs) {
    if (!CFG.profile) return;
    log('profile: ' + frames + ' frames, total ' + totalMs + ' ms (' + (totalMs / Math.max(1, frames)).toFixed(2) + ' ms/frame); ' +
        'level logic (CompCollectionProxyUpdate) ' + PROF.proxyMs + ' ms = ' + (PROF.proxyMs / Math.max(1, frames)).toFixed(2) +
        ' ms/frame; our frame hook ' + PROF.hidMs + ' ms; QueryPerformanceCounter calls/frame ' + (PROF.qpc / Math.max(1, frames)).toFixed(1) +
        '; everything else ' + (totalMs - PROF.proxyMs) + ' ms');
    log('fixed_update calls per logic frame (count: frames): live ' + fxHist('live') + ' | fast-forward ' + fxHist('ff'));
    FX.hist.ff = {};
    PROF.proxyMs = 0; PROF.hidMs = 0; PROF.qpc = 0;
    if (PROF.sym) return;
    PROF.sym = true;
    try {   // are PDB symbols usable in-process? which render/flip functions exist?
        [].forEach(function (pat) {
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
    S.mode = 'rec'; S.paused = true; S.ff = false; S.playStopAt = -1; S.frame = S.playIdx; S.chain = false;
    setSwap(1);
}
// A replay reached its end: in a chain, wait for the next level; otherwise stop.
function endPlay() {
    if (S.chain && S.segIdx + 1 < S.segs.length) {
        S.mode = 'wait'; S.waitFrames = 0; S.readySince = -1;
        log('chain: segment ' + (S.segIdx + 1) + '/' + S.segs.length + ' finished, waiting for the next level');
        return;
    }
    finishPlay();
}
function waitTick() {
    S.waitFrames++;
    if (S.readySince < 0) {
        if ((S.waitFrames & 1) === 0) {
            const r = evalLua(LEVEL_PROBE_LUA);
            if (r && r.indexOf('new') === 0) { S.readySince = S.waitFrames; S.nextLevelId = r.substring(4); }
        }
    } else if (S.waitFrames - S.readySince >= CFG.chainSettleFrames) {
        S.segIdx++;
        S.log = S.segs[S.segIdx].log; S.seed = S.segs[S.segIdx].seed;
        S.mode = 'play'; S.playIdx = 0; S.playStopAt = -1; S.restartPending = true;
        log('chain: segment ' + (S.segIdx + 1) + '/' + S.segs.length + ' starts (level ' + S.nextLevelId + ', ' + S.log.length + ' frames)');
        return;
    }
    if (S.waitFrames > CFG.chainTimeoutFrames) {
        log('chain: the next level did not appear within ' + CFG.chainTimeoutFrames + ' frames - stopped');
        S.playIdx = S.log.length; finishPlay();
    }
}
function startChain(instant, segs) {
    S.segs = segs; S.segIdx = 0; S.chain = true;
    S.log = segs[0].log; S.seed = segs[0].seed;
    S.mode = 'play'; S.playIdx = 0; S.playStopAt = -1; S.ff = !!instant;
    S.restartPending = true; S.paused = false; S.stepReq = 0;
    runLua(MARK_SEEN_LUA);            // the level we are standing in is not "new"
    if (instant) { ffT0 = Date.now(); setSwap(0); }
    log('chain: ' + segs.length + ' segments (frames: ' + segs.map(function (x) { return x.log.length; }).join(', ') + ')');
}
function playEnded() {
    return S.mode === 'play' && (S.playIdx >= S.log.length || (S.playStopAt >= 0 && S.playIdx >= S.playStopAt));
}
function toggle() {
    S.on = !S.on;
    if (S.on) { startRecording(); log('TAS ON (recording from the restart)'); }
    else { S.ff = false; S.chain = false; setSwap(1); setTitle(CFG.baseTitle); lastTitle = null; log('TAS OFF'); }
}

let mainTid = -1;
function frameBegin(inner) {
    mainTid = Process.getCurrentThreadId();
    if (S.ff) skewClock();
    D = { run: true, packet: null, restart: false, count: false, executed: false };
    frameNo++;
    S.live = null;
    const k = (inner || (S.ff && (frameNo & 3) !== 0)) ? null : sample();
    if (CFG.debug && !inner && (frameNo % 120) === 0)
        log('alive: step=' + DBG.step + ' kbPacket=' + DBG.kb + ' proxyUpdate=' + DBG.proxy + ' user32=' + DBG.user32 + ' focused=' + DBG.focus + ' F9raw=0x' + (DBG.vkRaw & 0xffff).toString(16) + ' on=' + S.on + (S.on ? ' fixedUpdateCalls/frame=' + fxHist('live') : ''));
    if (k && k.toggle.pressed) toggle();
    if (!S.on) return;
    if (k) handleKeys(k);

    if (S.restartPending) {
        S.restartPending = false;
        doRestart(S.chain && S.segIdx > 0);
        D.restart = true; D.packet = ZERO;
        S.frame = 0; S.playIdx = 0; S.held = ZERO;
        return;
    }
    if (S.mode === 'wait') { waitTick(); D.packet = ZERO; return; }
    if (playEnded()) endPlay();
    if (S.mode === 'wait') { D.packet = ZERO; return; }

    const holding = !!(k && k.hold.down);
    const paused = S.paused && !holding;
    if (paused && S.stepReq <= 0) { D.run = false; D.packet = S.held || ZERO; return; }
    if (paused) S.stepReq--;
    D.count = true;
    D.packet = (S.mode === 'play') ? packetFor(S.log[S.playIdx]) : null;
}

function onExecuted() {
    if (D.executed) return;
    D.executed = true;
    if (D.restart || !D.count) return;
    if (S.mode === 'play') {
        S.held = D.packet; S.playIdx++; S.frame = S.playIdx;
        if (playEnded()) endPlay();
    } else {
        const pk = S.live || S.held || ZERO;
        S.log.length = S.frame;            // drop any rewound-over future
        S.log.push(toHex(pk)); S.held = pk; S.frame = S.log.length;
    }
}

function handleKeys(k) {
    if (S.chain) {                      // while a chain plays only "cancel" is available
        if (k.pause.pressed) { S.playIdx = Math.min(S.playIdx, S.log.length); S.mode = 'play'; finishPlay(); log('chain cancelled'); }
        return;
    }
    if (S.ff) {
        if (k.pause.pressed) { S.playStopAt = S.playIdx; finishPlay(); log('fast-forward cancelled'); return; }
        if (k.back1.pressed || k.back20.pressed) {
            // pressing Y/U again while rewinding moves the target further back instead of being ignored
            const cur = S.playStopAt >= 0 ? S.playStopAt : S.log.length;
            const t = Math.max(0, cur - (k.back1.pressed ? 1 : 20));
            S.playStopAt = t;
            if (S.playIdx > t) S.restartPending = true;     // already past the new target: start the fast replay over
            log('rewind target -> frame ' + t);
        }
        return;
    }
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
    if (k.load.pressed) playFile(false);
    if (k.loadInstant.pressed) playFile(true);
    if (k.chain.pressed) playChain(false);
    if (k.chainInstant.pressed) playChain(true);
}

/* ---------------- save / load ---------------- */
function exportText() { return exportSeg(S.seed, S.log, (S.mode === 'rec') ? Math.min(S.frame, S.log.length) : S.log.length); }
function exportSeg(seed, logArr, n) {
    // While recording, a rewind discards the "future": only the frames up to the current position are saved.
    // While replaying a file (L), the whole log is saved.
    const lines = ['LDTAS 1', 'seed ' + seed, 'frames ' + n];
    let prev = ZERO_HEX;
    for (let i = 0; i < n; i++) if (logArr[i] !== prev) { lines.push(i + ' ' + logArr[i]); prev = logArr[i]; }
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
// A file holds one segment ("LDTAS 1") or several ("LDTAS 2": a header and the segments one after another).
function importAny(text) {
    const lines = text.split(/\r?\n/);
    if (lines[0] !== 'LDTAS 2') return [importText(text)];
    const blocks = []; let cur = null;
    for (let i = 2; i < lines.length; i++) {
        if (lines[i] === 'LDTAS 1') { cur = []; blocks.push(cur); }
        if (cur) cur.push(lines[i]);
    }
    return blocks.map(function (b) { return importText(b.join('\n')); });
}
function exportFull(segs) {
    return 'LDTAS 2\nsegments ' + segs.length + '\n' + segs.map(function (g) { return exportSeg(g.seed, g.log, g.log.length); }).join('');
}
function playFile(instant) {
    try {
        const segs = importAny(File.readAllText(GAME_DIR + '\\LDTAS_last.tas'));
        if (segs.length > 1) { startChain(instant, segs); return; }
        S.log = segs[0].log; S.seed = segs[0].seed;
        log('loaded ' + S.log.length + ' frames (seed ' + S.seed + ')');
        startPlayback(instant);
    } catch (e) { log('load failed: ' + e); }
}
function playChain(instant) {
    try {
        const list = File.readAllText(GAME_DIR + '\\LDTAS_chain.txt').split(/\r?\n/)
            .map(function (x) { return x.trim(); }).filter(function (x) { return x.length && x[0] !== '#'; });
        if (!list.length) { log('LDTAS_chain.txt is empty (one saved .tas file name per line)'); return; }
        let segs = [];
        list.forEach(function (name) {
            const part = importAny(File.readAllText(GAME_DIR + '\\' + name));
            log('chain: ' + name + ' = ' + part.map(function (g) { return g.log.length; }).join('+') + ' frames');
            segs = segs.concat(part);
        });
        try { File.writeAllText(GAME_DIR + '\\LDTAS_full.tas', exportFull(segs)); log('chain: combined file written to LDTAS_full.tas'); } catch (e) { log('could not write LDTAS_full.tas: ' + e); }
        startChain(instant, segs);
    } catch (e) { log('chain failed: ' + e + ' (create LDTAS_chain.txt next to the game, one .tas file name per line)'); }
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
    if (!CFG.showTitle || !S.on || (frameNo % (S.ff ? 240 : 4)) !== 0) return;
    const t = CFG.baseTitle + ' [TAS ' + (S.chain ? 'CHAIN ' + (S.segIdx + 1) + '/' + S.segs.length + (S.mode === 'wait' ? ' WAIT' : '') : (S.mode === 'play' ? 'PLAY' : 'REC')) + (S.paused ? ' PAUSED' : '') +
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
        const th = S.ff ? Date.now() : 0;
        frameBegin(false);
        updateTitle();
        if (th) PROF.hidMs += Date.now() - th;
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
    if (S.on && D.run && CFG.fixedDt) { fixDt(params); fixAccum(params); }
    const t0 = S.ff ? Date.now() : 0;
    FX.calls = 0; FX.inProxy = true;
    const r = proxyOrig(params, result);
    FX.inProxy = false;
    if (S.on && D.run) fxTally();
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
try {
    const fxs = DebugSymbol.findFunctionsMatching('*CompScriptFixedUpdate*');
    let fx = null;
    for (let i = 0; i < fxs.length; i++) if (fxs[i].sub(mod.base).toInt32() === 0x7F460) fx = fxs[i];
    if (!fx && fxs.length) fx = fxs[0];
    if (fx) Interceptor.attach(fx, { onEnter: function () { if (FX.inProxy) FX.calls++; } });
    log('fixed-update counter: ' + (fx ? 'ok' : 'NOT FOUND') + ' (' + fxs.length + ' match)');
} catch (e) { log('fixed-update counter FAILED: ' + e); }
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
        onEnter: function (args) { if (S.ff) PROF.qpc++; if (clockSkew !== 0) this.p = args[0]; },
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