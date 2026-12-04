const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs-extra');
const { applyGameIdentity } = require('../src/game/identity');

const SETTINGS = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!129 &1
PlayerSettings:
  companyName: Cmpose
  productName: UnityBase
  bundleVersion: 0.1.0
  overrideDefaultApplicationIdentifier: 0
  applicationIdentifier: {}
  AndroidMinSdkVersion: 25
  iOSTargetOSVersionString: 15.0
  iOSURLSchemes:
  - unitybase
`;

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gid-'));
    t.after(() => fs.remove(dir));
    await fs.outputFile(path.join(dir, 'ProjectSettings/ProjectSettings.asset'), SETTINGS);
    await fs.outputFile(path.join(dir, 'Assets/_Project/Core/Log/Cmpose.GameTemplate.Core.Log.asmdef'),
        '{\n    "name": "Cmpose.GameTemplate.Core.Log",\n    "rootNamespace": "Cmpose.GameTemplate.Core.Log",\n    "references": ["Cmpose.GameTemplate.Core.Domain"]\n}\n');
    await fs.outputFile(path.join(dir, 'Assets/_Project/Core/Log/Cmpose.GameTemplate.Core.Log.asmdef.meta'), 'fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\n');
    await fs.outputFile(path.join(dir, 'Assets/_Project/Core/Log/UnityLog.cs'),
        'namespace Cmpose.GameTemplate.Core.Log\n{\n    class UnityLog { const string Prefix = "[UnityBase] "; string s = "unitybase://game"; UnityEngine.Object o; }\n}\n');
    await fs.outputFile(path.join(dir, 'Assets/_Project/App/Panel.prefab'),
        '  m_EditorClassIdentifier: Cmpose.GameTemplate.App::Cmpose.GameTemplate.App.Panel\n');
    await fs.outputFile(path.join(dir, 'README.md'), '# UnityBase\n');
    await fs.outputFile(path.join(dir, 'Library/keep.asset'), 'Cmpose.GameTemplate');
    return dir;
}
const ARGS = { companyName: 'Acme', projectName: 'SkyHopper', appName: 'Sky Hopper', packageName: 'com.acme.skyhopper', minSdk: 26, iosVersion: '16.0' };

test('renames namespaces, asmdefs, YAML type names, files and ProjectSettings', async (t) => {
    const dir = await fixture(t);
    await applyGameIdentity(dir, ARGS);
    const asmdefPath = path.join(dir, 'Assets/_Project/Core/Log/Acme.SkyHopper.Core.Log.asmdef');
    const asmdef = JSON.parse(await fs.readFile(asmdefPath, 'utf8'));
    assert.deepStrictEqual([asmdef.name, asmdef.rootNamespace, asmdef.references], ['Acme.SkyHopper.Core.Log', 'Acme.SkyHopper.Core.Log', ['Acme.SkyHopper.Core.Domain']]);
    assert.ok(await fs.pathExists(`${asmdefPath}.meta`));
    assert.ok(!(await fs.pathExists(path.join(dir, 'Assets/_Project/Core/Log/Cmpose.GameTemplate.Core.Log.asmdef'))));
    const cs = await fs.readFile(path.join(dir, 'Assets/_Project/Core/Log/UnityLog.cs'), 'utf8');
    assert.match(cs, /namespace Acme\.SkyHopper\.Core\.Log/);
    assert.match(cs, /"\[SkyHopper\] "/);
    assert.match(cs, /"skyhopper:\/\/game"/);
    assert.match(cs, /UnityEngine\.Object/);
    assert.match(await fs.readFile(path.join(dir, 'Assets/_Project/App/Panel.prefab'), 'utf8'), /Acme\.SkyHopper\.App::Acme\.SkyHopper\.App\.Panel/);
    assert.strictEqual(await fs.readFile(path.join(dir, 'README.md'), 'utf8'), '# SkyHopper\n');
    assert.strictEqual(await fs.readFile(path.join(dir, 'Library/keep.asset'), 'utf8'), 'Cmpose.GameTemplate');
    const settings = await fs.readFile(path.join(dir, 'ProjectSettings/ProjectSettings.asset'), 'utf8');
    for (const line of ['companyName: Acme', 'productName: Sky Hopper', 'AndroidMinSdkVersion: 26', 'iOSTargetOSVersionString: 16.0', '  - skyhopper', 'Android: com.acme.skyhopper', 'iPhone: com.acme.skyhopper']) assert.ok(settings.includes(line), line);
});

test('a project named Unity keeps other Unity words', async (t) => {
    const dir = await fixture(t);
    await applyGameIdentity(dir, { ...ARGS, projectName: 'Unity' });
    const cs = await fs.readFile(path.join(dir, 'Assets/_Project/Core/Log/UnityLog.cs'), 'utf8');
    assert.match(cs, /class UnityLog/);
    assert.match(cs, /UnityEngine\.Object/);
    assert.match(cs, /namespace Acme\.Unity\.Core\.Log/);
});

test('renames folders deepest first and keeps their .meta', async (t) => {
    const dir = await fixture(t);
    await fs.outputFile(path.join(dir, 'Assets/Cmpose.GameTemplate.Mods/Cmpose.GameTemplate.Mods.Foo.cs'), 'class Foo {}\n');
    await fs.outputFile(path.join(dir, 'Assets/Cmpose.GameTemplate.Mods.meta'), 'guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n');
    const { renamedFiles } = await applyGameIdentity(dir, ARGS);
    assert.ok(await fs.pathExists(path.join(dir, 'Assets/Acme.SkyHopper.Mods/Acme.SkyHopper.Mods.Foo.cs')));
    assert.ok(await fs.pathExists(path.join(dir, 'Assets/Acme.SkyHopper.Mods.meta')));
    // the asmdef and its .meta, the folder, its .meta and the script inside
    assert.strictEqual(renamedFiles, 5);
});

test('every applicationIdentifier entry the template has gets the package, Standalone included', async (t) => {
    const dir = await fixture(t);
    const file = path.join(dir, 'ProjectSettings/ProjectSettings.asset');
    await fs.writeFile(file, SETTINGS.replace('  applicationIdentifier: {}\n',
        '  applicationIdentifier:\n    Android: io.cmpose.gametemplate\n    Standalone: io.cmpose.gametemplate\n    iPhone: io.cmpose.gametemplate\n    tvOS: io.cmpose.gametemplate\n'));
    await applyGameIdentity(dir, ARGS);
    const settings = await fs.readFile(file, 'utf8');
    assert.match(settings, /  applicationIdentifier:\n    Android: com\.acme\.skyhopper\n    Standalone: com\.acme\.skyhopper\n    iPhone: com\.acme\.skyhopper\n    tvOS: com\.acme\.skyhopper\n/);
    assert.ok(!settings.includes('io.cmpose'));
});

test('a name collision is found before anything is renamed', async (t) => {
    const dir = await fixture(t);
    await fs.outputFile(path.join(dir, 'Assets/Deep/Er/Cmpose.GameTemplate.Free.cs'), 'class Free {}\n');
    await fs.outputFile(path.join(dir, 'Assets/Cmpose.GameTemplate.Taken.cs'), 'class Taken {}\n');
    await fs.outputFile(path.join(dir, 'Assets/Acme.SkyHopper.Taken.cs'), 'class Other {}\n');
    await assert.rejects(applyGameIdentity(dir, ARGS), /cannot rename Assets\/Cmpose\.GameTemplate\.Taken\.cs: target exists/);
    assert.ok(await fs.pathExists(path.join(dir, 'Assets/Deep/Er/Cmpose.GameTemplate.Free.cs')));
    assert.match(await fs.readFile(path.join(dir, 'Assets/_Project/Core/Log/Cmpose.GameTemplate.Core.Log.asmdef'), 'utf8'), /"Cmpose\.GameTemplate\.Core\.Log"/);
});
