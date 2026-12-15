"use client";

import { useEffect, useState } from "react";

const DISABLE_DEVTOOLS =
  process.env.NEXT_PUBLIC_DISABLE_DEVTOOLS?.trim().toLowerCase() === "true";

export function DevToolsGuard() {
  const [devToolsDetected, setDevToolsDetected] = useState(false);

  useEffect(() => {
    if (!DISABLE_DEVTOOLS) return;

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.key) return;
      const key = event.key.toUpperCase();
      const hasCtrlOrMeta = event.ctrlKey || event.metaKey;

      const blocked =
        key === "F12" ||
        (hasCtrlOrMeta &&
          event.shiftKey &&
          ["I", "J", "C", "K", "E", "M"].includes(key)) ||
        (event.metaKey &&
          event.altKey &&
          ["I", "J", "C", "U"].includes(key)) ||
        (hasCtrlOrMeta && ["U", "S"].includes(key));

      if (blocked) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    // Silence console output methods when devtools protection is active
    const noop = () => undefined;
    const origLog = console.log;
    const origWarn = console.warn;
    const origInfo = console.info;
    const origDebug = console.debug;
    const origTable = console.table;

    console.log = noop;
    console.warn = noop;
    console.info = noop;
    console.debug = noop;
    console.table = noop;

    document.addEventListener("contextmenu", handleContextMenu, true);
    window.addEventListener("keydown", handleKeyDown, true);

    const checkDevTools = () => {
      // Check docked DevTools viewport size gap
      const widthGap = Math.abs(window.outerWidth - window.innerWidth);
      const heightGap = Math.abs(window.outerHeight - window.innerHeight);
      const isSizedLikeDesktop =
        window.innerWidth > 320 && window.innerHeight > 240;
      const dockedOpen =
        isSizedLikeDesktop && (widthGap > 240 || heightGap > 240);

      // Check debugger pause timing trap
      const t0 = performance.now();
      try {
        // Invoking debugger stops execution briefly only if DevTools is attached
        const trigger = new Function("debugger");
        trigger();
      } catch {
        // CSP fallback: ignore if blocked
      }
      const delta = performance.now() - t0;

      setDevToolsDetected(dockedOpen || delta > 120);
    };

    checkDevTools();
    const intervalId = window.setInterval(checkDevTools, 1200);
    window.addEventListener("resize", checkDevTools);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("resize", checkDevTools);
      document.removeEventListener("contextmenu", handleContextMenu, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      console.log = origLog;
      console.warn = origWarn;
      console.info = origInfo;
      console.debug = origDebug;
      console.table = origTable;
    };
  }, []);

  if (!DISABLE_DEVTOOLS || !devToolsDetected) {
    return null;
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      className="fixed inset-0 z-[99999] flex flex-col items-center justify-center bg-[#09090b] p-6 text-center text-white select-none"
    >
      <div className="max-w-md border border-[#3f3f46] bg-[#18181b] p-6 shadow-2xl">
        <div className="text-[15px] font-medium text-[#f87171]">
          Developer Tools Blocked
        </div>
        <p className="mt-2 text-[12.5px] text-[#d4d4d8]">
          Developer Tools and inspection shortcuts are disabled by security
          policy (`NEXT_PUBLIC_DISABLE_DEVTOOLS=true`). Please close browser
          DevTools to continue using SS Halmark.
        </p>
      </div>
    </div>
  );
}
