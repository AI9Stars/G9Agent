// Exercise the real shortcut macro in a disposable directory, without installing.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const builder = createRequire(require.resolve('electron-builder'));
const lib = path.dirname(builder.resolve('app-builder-lib/package.json'));
const { getMakeNsisPath, getNsisPluginsPath } = require(path.join(lib, 'out/toolsets/windows.js'));
const { NsisScriptGenerator } = require(path.join(lib, 'out/targets/nsis/nsisScriptGenerator.js'));
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g9agent-shortcut-'));
  try {
    const app = path.join(root, 'application 中文'), desktop = path.join(root, 'desktop 中文');
    fs.mkdirSync(app); fs.mkdirSync(desktop);
    fs.copyFileSync(path.join(process.env.WINDIR, 'System32/where.exe'), path.join(app, 'G9Agent.exe'));
    const desktopIcon = path.join(app, 'resources', 'icons', 'desktop.ico');
    fs.mkdirSync(path.dirname(desktopIcon), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '../resources/icons/desktop.ico'), desktopIcon);
    const binary = await getMakeNsisPath(), plugins = await getNsisPluginsPath();
    const generator = new NsisScriptGenerator();
    generator.addIncludeDir(path.join(lib, 'templates/nsis/include'));
    generator.addPluginDir('x86-unicode', path.join(plugins, 'x86-unicode'));
    generator.include(path.join(lib, 'templates/nsis/include/StdUtils.nsh'));
    generator.flags(['updated']);
    const output = path.join(root, 'shortcut-test.exe');
    const helper = path.join(root, 'install-payload.exe');
    execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), [
      '/nologo', '/optimize+', '/target:exe', '/platform:anycpu', `/out:${helper}`,
      path.resolve(__dirname, '../resources/installer/InstallPayload.cs'),
    ], { windowsHide: true });
    const script = `Unicode true
RequestExecutionLevel user
SilentInstall silent
${generator.build()}
!define PRODUCT_NAME "G9Agent"
!define PRODUCT_FILENAME "G9Agent"
!define APP_ID "cn.g9agent.test"
!define VERSION "2026.1102.0"
!define PROJECT_DIR "${path.resolve(__dirname, '..')}"
!include "${path.resolve(__dirname, '../resources/installer.nsh')}"
!include "common.nsh"
Name "G9Agent shortcut verification"
OutFile "${output}"
InstallDir "${app}"
Section
  InitPluginsDir
  File /oname=$PLUGINSDIR\\install-payload.exe "${helper}"
  !insertmacro G9AgentDesktopShortcut "${desktop}"
  CreateShortCut "${desktop}\\Old.lnk" "$INSTDIR\\G9Agent.exe" "--keep-me" "$INSTDIR\\G9Agent.exe" 0
  WinShell::SetLnkAUMI "${desktop}\\Old.lnk" "${'${APP_ID}'}"
  CreateShortCut "${desktop}\\Custom.lnk" "$INSTDIR\\G9Agent.exe" "" "$SYSDIR\\shell32.dll" 1
  CreateShortCut "${desktop}\\Other.lnk" "$SYSDIR\\where.exe" "" "$INSTDIR\\G9Agent.exe" 0
  !insertmacro G9AgentUpgradeShortcut "${desktop}\\Old.lnk"
  !insertmacro G9AgentUpgradeShortcut "${desktop}\\Custom.lnk"
  !insertmacro G9AgentUpgradeShortcut "${desktop}\\Other.lnk"
  !insertmacro G9AgentUpgradeShortcut "${desktop}\\Missing.lnk"
  !insertmacro G9AgentRefreshIcon "${app}\\G9Agent.exe"
  !insertmacro G9AgentRefreshIcon "${desktop}\\G9Agent.lnk"
  !insertmacro G9AgentRefreshIcon "${desktop}\\Missing.lnk"
SectionEnd
`;
    execFileSync(binary.path, ['-V2', '-INPUTCHARSET', 'UTF8', '-'], { cwd: path.join(lib, 'templates/nsis'), input: script, env: { ...process.env, ...binary.env }, stdio: 'pipe' });
    execFileSync(output, ['/S'], { windowsHide: true, timeout: 30000 });
    const link = path.join(desktop, 'G9Agent.lnk');
    assert.equal(fs.existsSync(path.join(desktop, 'Missing.lnk')), false);
    assert.ok(fs.statSync(link).size > 0);
    // Keep the read-only check inline so it also runs on hosts that disable .ps1 files.
    const inspect = `
      [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
      $linkPath = $env:PD_TEST_SHORTCUT
      $shell = New-Object -ComObject WScript.Shell
      $link = $shell.CreateShortcut($linkPath)
      $folder = (New-Object -ComObject Shell.Application).Namespace([IO.Path]::GetDirectoryName($linkPath))
      $id = $folder.ParseName([IO.Path]::GetFileName($linkPath)).ExtendedProperty('System.AppUserModel.ID')
      $old = $shell.CreateShortcut((Join-Path $folder.Self.Path 'Old.lnk'))
      $custom = $shell.CreateShortcut((Join-Path $folder.Self.Path 'Custom.lnk'))
      $other = $shell.CreateShortcut((Join-Path $folder.Self.Path 'Other.lnk'))
      $oldId = $folder.ParseName('Old.lnk').ExtendedProperty('System.AppUserModel.ID')
      @{target=$link.TargetPath;icon=$link.IconLocation;id=$id;old=$old.IconLocation;oldId=$oldId;args=$old.Arguments;custom=$custom.IconLocation;other=$other.IconLocation} | ConvertTo-Json -Compress
    `;
    const result = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', inspect], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, PD_TEST_SHORTCUT: link }, timeout: 30000,
    }));
    assert.equal(result.target.toLowerCase(), path.join(app, 'G9Agent.exe').toLowerCase());
    assert.equal(result.id, 'cn.g9agent.test');
    assert.equal(result.icon.toLowerCase().replace(/,\s*0$/, ''), desktopIcon.toLowerCase());
    assert.equal(result.old, result.icon);
    assert.equal(result.oldId, result.id);
    assert.equal(result.args, '--keep-me');
    assert.equal(result.other.toLowerCase().replace(/,\s*0$/, ''), result.target.toLowerCase());
    assert.match(result.custom, /shell32\.dll,\s*1$/i);
    console.log('PASS: real desktop shortcut target, icon and AppUserModelID; Unicode paths; no user desktop modified.');
  } finally {
    const resolved = fs.realpathSync(root), parent = fs.realpathSync(os.tmpdir());
    if (path.dirname(resolved) !== parent || !path.basename(resolved).startsWith('g9agent-shortcut-')) throw new Error('Unexpected test cleanup path');
    fs.rmSync(resolved, { recursive: true, force: true });
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
