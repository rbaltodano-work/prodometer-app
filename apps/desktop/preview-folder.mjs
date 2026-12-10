// Opens the system's own "choose a folder" window for the browser preview.
//
// A web page cannot learn the full path of a folder the person picks (the browser hides it),
// and Prodometer links repositories by their path. So while the Vite dev server runs, this
// plugin shows the computer's folder window on the page's behalf and answers with the path
// that was chosen. It is the preview's stand-in for the desktop app's native dialog.
//
//   * it only asks the person and reports the answer: it does not read, list or change
//     anything in the folder;
//   * the program that shows the window is run with an argument array, never a shell string,
//     and the folder to start in travels in an environment variable, never inside the script;
//   * one window at a time;
//   * like the store (preview-store.mjs), it answers only requests addressed to this
//     computer, from the page it serves, carrying the same custom header.
//
// Windows is the platform this was run on. The macOS (osascript) and Linux (zenity) branches
// follow those tools' documented use and have not been run.

import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { refusal } from './preview-store.mjs';

export const FOLDER_PATH = '/__prodometer/pick-folder';

const MAX_BODY = 16 * 1024;
/** A window left open this long is closed; nobody is choosing any more. */
const TIMEOUT_MILLIS = 10 * 60_000;

// The dev server is a background process, so Windows will not let it put a window in front
// of the browser. On 2026-12-10 (Windows 11, build 26300), with the dev server started from a
// terminal, Windows also ignored "always on top" for its windows: the dialog sat hidden
// behind the browser with no taskbar button to find it by, and every later Browse was refused
// because a window was already open. So:
//   * the owner has a taskbar button named for the task (shown a second time, because the
//     hidden start-up Node asks for applies to the first window shown). It flashes until the
//     dialog is in front, and clicking it brings the dialog up;
//   * once the dialog is up it is titled, raised and asked for the foreground, and while it is
//     open it is put back on top if it drops behind. That works when the dev server was
//     started by the app in front, and does no harm when Windows ignores it.
// The window is Windows' own folder window: the Explorer-style Open window set to choose
// folders (the common item dialog, through its COM interface, as .NET Framework has no
// wrapper for it), with the address bar, the sidebar and a box to paste a path into. If it
// cannot be opened, the older folder tree (FolderBrowserDialog) is shown instead.
// The start folder comes from the environment.
const FOLDER_WINDOW_TYPE = `
using System;
using System.Runtime.InteropServices;
namespace Prodometer {
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {
    void BindToHandler(IntPtr bindContext, ref Guid handler, ref Guid interfaceId, out IntPtr result);
    void GetParent(out IShellItem parent);
    void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetAttributes(uint mask, out uint attributes);
    void Compare(IShellItem other, uint hint, out int order);
  }
  // IFileDialog, in its vtable's order, up to the last method used.
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint count, IntPtr specs);
    void SetFileTypeIndex(uint index);
    void GetFileTypeIndex(out uint index);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem folder);
    void SetFolder(IShellItem folder);
    void GetFolder(out IShellItem folder);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  public static class FolderWindow {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr bindContext, ref Guid interfaceId, out IShellItem item);
    const uint PICKFOLDERS = 0x20, FORCEFILESYSTEM = 0x40, PATHMUSTEXIST = 0x800;
    const int CANCELLED = unchecked((int)0x800704C7);
    const uint FILESYSPATH = 0x80058000;
    // The dialog, set to choose a folder and opened at the start folder when there is one.
    public static IFileDialog Create(string title, string start) {
      var dialog = (IFileDialog)new FileOpenDialog();
      uint options;
      dialog.GetOptions(out options);
      dialog.SetOptions(options | PICKFOLDERS | FORCEFILESYSTEM | PATHMUSTEXIST);
      dialog.SetTitle(title);
      if (!String.IsNullOrEmpty(start)) {
        try {
          var id = typeof(IShellItem).GUID;
          IShellItem folder;
          SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out folder);
          dialog.SetFolder(folder);
        } catch (Exception) { }
      }
      return dialog;
    }
    // The chosen folder's path, or null when the person cancels.
    public static string Choose(IntPtr owner, string title, string start) {
      var dialog = Create(title, start);
      try {
        int result = dialog.Show(owner);
        if (result == CANCELLED) return null;
        Marshal.ThrowExceptionForHR(result);
        IShellItem item;
        dialog.GetResult(out item);
        string path;
        item.GetDisplayName(FILESYSPATH, out path);
        return path;
      } finally {
        Marshal.ReleaseComObject(dialog);
      }
    }
  }
}
`;

const WINDOWS_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
${FOLDER_WINDOW_TYPE}
'@
Add-Type -Namespace Prodometer -Name Window -MemberDefinition @'
public delegate bool EnumProc(IntPtr window, IntPtr data);
[DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread, EnumProc callback, IntPtr data);
[DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int size);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
[DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
[DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SetWindowText(IntPtr window, string text);
[DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
static readonly IntPtr TOPMOST = new IntPtr(-1);
const uint NOSIZE = 0x1, NOMOVE = 0x2, NOACTIVATE = 0x10, SHOWWINDOW = 0x40;
public static void Reveal(IntPtr w) { ShowWindow(w, 8); }
[StructLayout(LayoutKind.Sequential)] struct FlashInfo { public uint size; public IntPtr window; public uint flags; public uint count; public uint timeout; }
[DllImport("user32.dll")] static extern bool FlashWindowEx(ref FlashInfo info);
[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
// Flashes the taskbar button until the window is brought forward (FLASHW_TRAY | FLASHW_TIMERNOFG).
public static void FlashUnlessInFront(IntPtr owner, IntPtr dialog) {
  if (GetForegroundWindow() == dialog) return;
  var info = new FlashInfo { window = owner, flags = 0x2 | 0xC };
  info.size = (uint)Marshal.SizeOf(info);
  FlashWindowEx(ref info);
}
public static IntPtr Dialog() {
  IntPtr found = IntPtr.Zero;
  EnumThreadWindows(GetCurrentThreadId(), (w, d) => {
    var name = new System.Text.StringBuilder(32);
    GetClassName(w, name, name.Capacity);
    if (name.ToString() == "#32770" && IsWindowVisible(w)) { found = w; return false; }
    return true;
  }, IntPtr.Zero);
  return found;
}
public static void Bring(IntPtr w, string title) {
  SetWindowText(w, title);
  SetWindowPos(w, TOPMOST, 0, 0, 0, 0, NOSIZE | NOMOVE | SHOWWINDOW);
  SetForegroundWindow(w);
}
public static void KeepOnTop(IntPtr w) {
  if ((GetWindowLong(w, -20) & 0x8) == 0) SetWindowPos(w, TOPMOST, 0, 0, 0, 0, NOSIZE | NOMOVE | NOACTIVATE);
}
'@
[System.Windows.Forms.Application]::EnableVisualStyles()
$title = 'Choose the folder to link'
$owner = New-Object System.Windows.Forms.Form
$owner.Text = $title
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show()
# Node starts this hidden, and Windows applies that to the first window shown: show it again.
[Prodometer.Window]::Reveal($owner.Handle)
$script:raised = $false
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
  $window = [Prodometer.Window]::Dialog()
  if ($window -eq [IntPtr]::Zero) { return }
  if ($script:raised) { [Prodometer.Window]::KeepOnTop($window) }
  else { $script:raised = $true; [Prodometer.Window]::Bring($window, $title); [Prodometer.Window]::FlashUnlessInFront($owner.Handle, $window) }
})
$timer.Start()
$chosen = $null
try {
  $chosen = [Prodometer.FolderWindow]::Choose($owner.Handle, $title, $env:PRODOMETER_START)
} catch {
  # The older folder tree, raised like the first.
  $script:raised = $false
  $tree = New-Object System.Windows.Forms.FolderBrowserDialog
  $tree.Description = $title
  $tree.ShowNewFolderButton = $true
  if ($env:PRODOMETER_START) { $tree.SelectedPath = $env:PRODOMETER_START }
  if ($tree.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $chosen = $tree.SelectedPath }
}
$timer.Stop()
$owner.Close()
if ($chosen) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  [Console]::Out.Write($chosen)
}
`;

/** The program, arguments and environment that show the folder window on this platform; null when there is none. */
export function folderWindowCommand(platform = process.platform, start = '') {
  const startFolder = start && isAbsolute(start) && !start.includes('\0') ? start : '';
  if (platform === 'win32') {
    return {
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_SCRIPT],
      env: { PRODOMETER_START: startFolder },
    };
  }
  if (platform === 'darwin') {
    return {
      file: 'osascript',
      args: ['-e', 'POSIX path of (choose folder with prompt "Choose the folder to link")'],
      env: {},
    };
  }
  if (platform === 'linux') {
    return {
      file: 'zenity',
      args: ['--file-selection', '--directory', '--title=Choose the folder to link', ...(startFolder ? [`--filename=${startFolder.replace(/\/?$/, '/')}`] : [])],
      env: {},
    };
  }
  return null;
}

/** Drops the line ending the platform tools add; macOS also ends a folder with a slash. */
export function cleanPath(output) {
  const text = output.replace(/[\r\n]+$/, '');
  if (text === '') return null;
  return text.length > 1 && /[\\/]$/.test(text) && !/^[A-Za-z]:[\\/]$/.test(text) ? text.slice(0, -1) : text;
}

/**
 * Shows the folder window and resolves to the chosen path, or null when it was cancelled.
 * Rejects when the program cannot be run (for example `zenity` is not installed).
 */
export function chooseFolder(start = '', { platform = process.platform, run = execFile } = {}) {
  const command = folderWindowCommand(platform, start);
  return new Promise((resolve, reject) => {
    if (!command) return reject(Object.assign(new Error('This computer has no folder window the preview knows how to open.'), { code: 'UNSUPPORTED' }));
    run(
      command.file,
      command.args,
      { timeout: TIMEOUT_MILLIS, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8', env: { ...process.env, ...command.env } },
      (error, stdout) => {
        if (error) {
          // zenity and osascript exit non-zero when the person cancels, with nothing on stdout.
          if (typeof error.code === 'number' && stdout.trim() === '') return resolve(null);
          return reject(error);
        }
        resolve(cleanPath(stdout));
      },
    );
  });
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Too large.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * The request handler, mounted at FOLDER_PATH.
 *   GET  /                    { available }: whether this computer can show a folder window
 *   POST /   body { start? }  { path }: the chosen folder, or null when it was cancelled
 */
export function createFolderHandler(choose = chooseFolder, available = () => folderWindowCommand() !== null) {
  let open = false;
  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    if (req.method === 'GET') return send(res, 200, { available: available() });
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
    if (open) return send(res, 409, { error: 'A folder window is already open. Finish with it first.' });
    open = true;
    try {
      const raw = await readBody(req);
      const body = raw.trim() === '' ? {} : JSON.parse(raw);
      const start = typeof body?.start === 'string' ? body.start.trim() : '';
      return send(res, 200, { path: await choose(start) });
    } catch (error) {
      if (error instanceof SyntaxError) return send(res, 400, { error: 'The request was not valid JSON.' });
      if (error?.code === 'ENOENT') return send(res, 501, { error: 'The program that shows the folder window is not installed on this computer.' });
      return send(res, error?.code === 'UNSUPPORTED' ? 501 : 500, { error: error instanceof Error ? error.message : 'Could not open the folder window.' });
    } finally {
      open = false;
    }
  };
}

/** The Vite plugin: shows the system's folder window while the dev server runs. */
export function previewFolder() {
  return {
    name: 'prodometer-preview-folder',
    configureServer(server) {
      server.middlewares.use(FOLDER_PATH, createFolderHandler());
    },
  };
}
