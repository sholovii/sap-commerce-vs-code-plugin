// JXA for `osascript -l JavaScript scripts/window-id.js <pid>…` (macOS): prints the id of the
// largest normal window that one of the given processes owns, for `screencapture -l <id>`, which
// captures that window alone. The screenshots test (packages/client/test/screenshots.test.ts)
// passes its own process and its parents: the VS Code window it runs in.
/* global ObjC, $ -- JavaScript for Automation's own */
ObjC.import('CoreGraphics');
ObjC.import('Foundation');

// osascript calls run with the arguments.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function run(argv) {
  const pids = argv.map(Number);
  const windows = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0));
  let best;
  for (let i = 0; i < windows.count; i++) {
    const window = windows.objectAtIndex(i);
    if (window.objectForKey('kCGWindowLayer').js !== 0) continue;
    if (!pids.includes(window.objectForKey('kCGWindowOwnerPID').js)) continue;
    const bounds = window.objectForKey('kCGWindowBounds');
    const area = bounds.objectForKey('Width').js * bounds.objectForKey('Height').js;
    if (!best || area > best.area) best = { id: window.objectForKey('kCGWindowNumber').js, area };
  }
  return best ? String(best.id) : '';
}
