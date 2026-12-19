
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
