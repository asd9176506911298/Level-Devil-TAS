state("Level Devil") {}

startup {
    settings.Add("split_sublevel", false, "Split on every sublevel (otherwise per Portal)");
    settings.Add("split_boss_check", true, "Final split when boss is defeated (1-16-5, 2-14-1, 3-16-5)");
}

init {
    if (timer.CurrentTimingMethod != TimingMethod.GameTime) {
        var mbox = System.Windows.Forms.MessageBox.Show(
            timer.Form,
            "This auto splitter tracks the in-game Speedrun timer using Game Time.\nWould you like to switch to Game Time?",
            "LiveSplit | Level Devil",
            System.Windows.Forms.MessageBoxButtons.YesNo,
            System.Windows.Forms.MessageBoxIcon.Question
        );
        if (mbox == System.Windows.Forms.DialogResult.Yes) {
            timer.CurrentTimingMethod = TimingMethod.GameTime;
        }
    }

    current.chapter = 0;
    current.portal = 0;
    current.level = 0;
    current.isSpeedrun = false;
    current.elapsed = 0.0;
    current.timerRunning = false;

    vars.gScriptContextAddr = IntPtr.Zero;
    vars.luaStateOffset = 0xE0;
    vars.cachedL = IntPtr.Zero;
    vars.cachedRegTab = IntPtr.Zero;
    vars.cachedGmTab = IntPtr.Zero;

    vars.timerTabs = new System.Collections.Generic.List<IntPtr>();
    vars.speedrunTab = IntPtr.Zero;
    vars.displayElapsed = 0.0;

    const ulong NIL_TV = 0xFFFFFFFFFFFFFFFFUL;

    vars.Unmask = (Func<ulong, IntPtr>)(tv => new IntPtr((long)(tv & 0x7FFFFFFFFFFFUL)));
    vars.TagOf  = (Func<ulong, uint>)(tv => (uint)(tv >> 47));
    vars.IsNum  = (Func<ulong, bool>)(tv => (tv >> 47) < 0x1FFF3UL);

    vars.ReadTableField = (Func<IntPtr, string, ulong>)((tabPtr, targetKey) => {
        if (tabPtr == IntPtr.Zero) return NIL_TV;

        IntPtr nodePtr = game.ReadPointer(tabPtr + 0x28);
        uint hmask = game.ReadValue<uint>(tabPtr + 0x34);
        if (nodePtr == IntPtr.Zero || hmask > 4096) return NIL_TV;

        int count = (int)hmask + 1;
        byte[] nodes = game.ReadBytes(nodePtr, count * 24);
        if (nodes == null) return NIL_TV;

        for (int i = 0; i < count; i++) {
            int off = i * 24;
            ulong keyTv = BitConverter.ToUInt64(nodes, off + 8);
            if ((uint)(keyTv >> 47) != 0x1FFFB) continue;

            IntPtr strPtr = new IntPtr((long)(keyTv & 0x7FFFFFFFFFFFUL));
            uint len = game.ReadValue<uint>(strPtr + 0x14);
            if (len != targetKey.Length || len > 128) continue;

            byte[] strBytes = game.ReadBytes(strPtr + 0x18, (int)len);
            if (strBytes == null) continue;

            if (System.Text.Encoding.UTF8.GetString(strBytes) == targetKey) {
                return BitConverter.ToUInt64(nodes, off);
            }
        }
        return NIL_TV;
    });

    vars.FindTimerTabs = (Func<IntPtr, System.Collections.Generic.List<IntPtr>>)((regTab) => {
        var list = new System.Collections.Generic.List<IntPtr>();
        if (regTab == IntPtr.Zero) return list;

        IntPtr arrPtr = game.ReadPointer(regTab + 0x10);
        uint asize = game.ReadValue<uint>(regTab + 0x30);
        if (arrPtr == IntPtr.Zero || asize == 0 || asize > 8192) return list;

        byte[] arrBytes = game.ReadBytes(arrPtr, (int)asize * 8);
        if (arrBytes == null) return list;

        for (int i = 0; i < (int)asize; i++) {
            ulong tv = BitConverter.ToUInt64(arrBytes, i * 8);
            if ((uint)(tv >> 47) != 0x1FFF4) continue;

            IntPtr tab = new IntPtr((long)(tv & 0x7FFFFFFFFFFFUL));
            if (tab == IntPtr.Zero) continue;

            uint hmask = game.ReadValue<uint>(tab + 0x34);
            if (hmask > 15) continue;

            if (vars.ReadTableField(tab, "elapsed") == NIL_TV) continue;
            if (vars.ReadTableField(tab, "running") == NIL_TV) continue;
            if (vars.ReadTableField(tab, "_last_ms") == NIL_TV) continue;

            list.Add(tab);
        }
        return list;
    });

    // 1. 取得主程式 EXE 與 .text 區段範圍 (避開其他不可讀區段導致掃描失敗)
    var exe = game.MainModuleWow64Safe();
    IntPtr scanBase = exe.BaseAddress;
    int scanSize = exe.ModuleMemorySize;

    int peOff = game.ReadValue<int>(exe.BaseAddress + 0x3C);
    if (peOff > 0 && peOff < 0x1000) {
        ushort optSize = game.ReadValue<ushort>(exe.BaseAddress + peOff + 20);
        IntPtr firstSec = exe.BaseAddress + peOff + 24 + optSize;
        uint textVSize = game.ReadValue<uint>(firstSec + 0x08);
        uint textVA    = game.ReadValue<uint>(firstSec + 0x0C);
        if (textVA > 0 && textVSize > 0 && textVSize < (uint)exe.ModuleMemorySize) {
            scanBase = exe.BaseAddress + (int)textVA;
            scanSize = (int)textVSize;
        }
    }

    print("[LevelDevil ASL] Scanning " + exe.ModuleName + " .text @ " + scanBase.ToString("X") + " size=0x" + scanSize.ToString("X"));
    var scanner = new SignatureScanner(game, scanBase, scanSize);

    // 主 Pattern: dmGameObject::DoDeleteInstance 裡讀取 g_ScriptContext 與呼叫 GetLuaState
    var delHit = scanner.Scan(new SigScanTarget(0,
        "B8 00 04 00 00 66 85 ?? ?? ?? 00 00 74 ?? 48 8B 0D ?? ?? ?? ?? 48 8B ?? ?? E8 ?? ?? ?? ?? 48 8B C8 48 8B ?? E8"));

    if (delHit != IntPtr.Zero) {
        IntPtr ctxDisp = delHit + 17;
        vars.gScriptContextAddr = ctxDisp + 4 + game.ReadValue<int>(ctxDisp);

        // 順便跳進 dmScript::GetLuaState 自動讀取 m_LuaState 的結構偏移 (目前為 0xE0)
        IntPtr getLuaDisp = delHit + 26;
        IntPtr getLuaFunc = getLuaDisp + 4 + game.ReadValue<int>(getLuaDisp);
        byte[] prefix = game.ReadBytes(getLuaFunc + 5, 3);
        if (prefix != null && prefix[0] == 0x48 && prefix[1] == 0x8B && prefix[2] == 0x81) {
            vars.luaStateOffset = game.ReadValue<int>(getLuaFunc + 8);
        }

        print("[LevelDevil ASL] DoDeleteInstance hit! g_ScriptContext=" +
              ((IntPtr)vars.gScriptContextAddr).ToString("X") +
              " m_LuaState=0x" + ((int)vars.luaStateOffset).ToString("X"));
    } else {
        // 備援 Pattern: dmGameObject::Initialize
        var initDisp = scanner.Scan(new SigScanTarget(17,
            "40 53 48 83 EC 20 48 ?? ?? E8 ?? ?? ?? ?? 48 89 1D ?? ?? ?? ?? 48 83 C4 20 5B C3"));
        if (initDisp != IntPtr.Zero) {
            vars.gScriptContextAddr = initDisp + 4 + game.ReadValue<int>(initDisp);
            print("[LevelDevil ASL] Initialize fallback hit! g_ScriptContext=" +
                  ((IntPtr)vars.gScriptContextAddr).ToString("X"));
        } else {
            print("[LevelDevil ASL] Pattern scan failed!");
        }
    }
}

update {
    if ((IntPtr)vars.gScriptContextAddr == IntPtr.Zero) return false;

    IntPtr ctx = game.ReadPointer((IntPtr)vars.gScriptContextAddr);
    if (ctx == IntPtr.Zero) return false;

    IntPtr L = game.ReadPointer(ctx + (int)vars.luaStateOffset);
    if (L == IntPtr.Zero) return false;

    if (L != (IntPtr)vars.cachedL || (IntPtr)vars.cachedGmTab == IntPtr.Zero) {
        vars.cachedL = L;
        vars.cachedRegTab = IntPtr.Zero;
        vars.cachedGmTab = IntPtr.Zero;
        vars.speedrunTab = IntPtr.Zero;
        ((System.Collections.Generic.List<IntPtr>)vars.timerTabs).Clear();

        IntPtr g = game.ReadPointer(L + 0x10);
        if (g == IntPtr.Zero) return false;

        ulong regTv = game.ReadValue<ulong>(g + 0x110);
        if (vars.TagOf(regTv) != 0x1FFF4) return false;
        vars.cachedRegTab = vars.Unmask(regTv);

        ulong loadedTv = vars.ReadTableField((IntPtr)vars.cachedRegTab, "_LOADED");
        if (vars.TagOf(loadedTv) != 0x1FFF4) return false;

        ulong gmTv = vars.ReadTableField(vars.Unmask(loadedTv), "_modules.gamemanager");
        if (vars.TagOf(gmTv) != 0x1FFF4) return false;

        vars.cachedGmTab = vars.Unmask(gmTv);
    }

    ulong srTv = vars.ReadTableField((IntPtr)vars.cachedGmTab, "is_speedrunmode");
    current.isSpeedrun = (vars.TagOf(srTv) == 0x1FFFD);

    ulong curTv = vars.ReadTableField((IntPtr)vars.cachedGmTab, "currentlevel");
    if (vars.TagOf(curTv) == 0x1FFF4) {
        IntPtr curTab = vars.Unmask(curTv);
        ulong chTv = vars.ReadTableField(curTab, "chapter");
        ulong poTv = vars.ReadTableField(curTab, "portal");
        ulong lvTv = vars.ReadTableField(curTab, "level");

        if (vars.IsNum(chTv)) current.chapter = (int)BitConverter.Int64BitsToDouble((long)chTv);
        if (vars.IsNum(poTv)) current.portal  = (int)BitConverter.Int64BitsToDouble((long)poTv);
        if (vars.IsNum(lvTv)) current.level   = (int)BitConverter.Int64BitsToDouble((long)lvTv);
    }

    if ((IntPtr)vars.speedrunTab == IntPtr.Zero) {
        var tabs = (System.Collections.Generic.List<IntPtr>)vars.timerTabs;
        if (tabs.Count < 2) {
            vars.timerTabs = vars.FindTimerTabs((IntPtr)vars.cachedRegTab);
            tabs = (System.Collections.Generic.List<IntPtr>)vars.timerTabs;
        }

        if (current.isSpeedrun) {
            foreach (IntPtr tab in tabs) {
                ulong rnTv = vars.ReadTableField(tab, "running");
                ulong elTv = vars.ReadTableField(tab, "elapsed");
                bool rn = (vars.TagOf(rnTv) == 0x1FFFD);
                double el = vars.IsNum(elTv) ? BitConverter.Int64BitsToDouble((long)elTv) : 0.0;
                if (rn || el > 0.0) {
                    vars.speedrunTab = tab;
                    break;
                }
            }
        }
    }

    if ((IntPtr)vars.speedrunTab != IntPtr.Zero) {
        ulong elTv = vars.ReadTableField((IntPtr)vars.speedrunTab, "elapsed");
        ulong rnTv = vars.ReadTableField((IntPtr)vars.speedrunTab, "running");

        if (vars.IsNum(elTv)) current.elapsed = BitConverter.Int64BitsToDouble((long)elTv);
        current.timerRunning = (vars.TagOf(rnTv) == 0x1FFFD);
    }

    if (current.isSpeedrun && current.elapsed > 0.0) {
        vars.displayElapsed = current.elapsed;
    }

    string lvlText = current.chapter + "-" + current.portal + "-" + current.level;
    timer.Run.Metadata.SetCustomVariable("Level", lvlText);
}

start {
    if (!old.isSpeedrun && current.isSpeedrun) {
        vars.displayElapsed = 0.0;
        return true;
    }
    return false;
}

isLoading {
    return true;
}

gameTime {
    return TimeSpan.FromSeconds((double)vars.displayElapsed);
}

split {
    bool isBossKillTransition =
        current.chapter == old.chapter && current.portal == old.portal &&
        ((current.chapter == 1 && old.portal == 16 && old.level == 5 && current.level == 6) ||
         (current.chapter == 2 && old.portal == 14 && old.level == 1 && current.level == 2) ||
         (current.chapter == 3 && old.portal == 16 && old.level == 5 && current.level == 6));

    bool isEndingExit =
        old.isSpeedrun && !current.isSpeedrun &&
        ((old.chapter == 1 && old.portal == 16 && old.level == 6) ||
         (old.chapter == 2 && old.portal == 14 && old.level == 2) ||
         (old.chapter == 3 && old.portal == 16 && old.level == 6));

    if (!settings["split_boss_check"] && isEndingExit) {
        return true;
    }

    if (!old.isSpeedrun || !current.isSpeedrun) return false;

    if (isBossKillTransition) {
        return settings["split_boss_check"];
    }

    if (settings["split_sublevel"]) {
        return current.chapter != old.chapter || current.portal != old.portal || current.level != old.level;
    } else {
        return current.chapter == old.chapter && current.portal > old.portal;
    }
}

reset {
    if (old.isSpeedrun && !current.isSpeedrun) {
        bool finishedRun =
            (old.chapter == 1 && old.portal == 16 && old.level == 6) ||
            (old.chapter == 2 && old.portal == 14 && old.level == 2) ||
            (old.chapter == 3 && old.portal == 16 && old.level == 6);
        return !finishedRun;
    }
    return false;
}