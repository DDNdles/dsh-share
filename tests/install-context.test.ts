import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { afterEach, describe, expect, it } from 'vitest';
import { SHARE_EXPORT_PATH, SHARE_IMPORT_PATH, SHARE_INSPECT_PATH } from '../src/core/types.js';

const tempDirs: string[] = [];
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('dsh-share packed host module activation', () => {
  it('activates cleanly inside a real Cordis + TypertGateway context, mounts HTTP routes, RPC, and /share, and disposes cleanly', async () => {
    const repoRoot = process.env['DSH_SHARE_REPO_ROOT'] ?? path.resolve(import.meta.dirname, '..');
    const tarball = process.env['DSH_SHARE_TARBALL'];
    let entryFile = path.join(repoRoot, 'dist', 'host', 'index.js');

    if (tarball) {
      const unpackDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-share-tar-'));
      tempDirs.push(unpackDir);
      const tarRes = spawnSync('tar', ['-xzf', tarball, '-C', unpackDir], { encoding: 'utf8' });
      expect(tarRes.status).toBe(0);
      const pkgDir = path.join(unpackDir, 'package');
      const pkgJson = JSON.parse(await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8'));
      expect(pkgJson.name).toBe('dsh-share');
      expect(pkgJson.main).toBe('./dist/host/index.js');
      for (const required of [
        'dist/host/index.js',
        'dist/client.js',
        'cordis.patch.yml',
        'icon.svg',
        'locale/zh.json',
        'locale/en.json',
        'docs/DETAIL.zh.md',
        'docs/DETAIL.md',
      ]) {
        await expect(fs.access(path.join(pkgDir, required))).resolves.toBeUndefined();
      }
      entryFile = path.join(pkgDir, 'dist', 'host', 'index.js');
    }

    const plugin = await import(pathToFileURL(entryFile).href);
    expect(plugin.name).toBe('dsh-share');

    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-share-data-'));
    tempDirs.push(dataDir);

    const registeredRoutes = new Map<string, any>();
    const registeredCommands = new Map<string, any>();

    const ctx: any = new Context();
    new TypertRegistry(ctx);
    ctx.provide('remoteAccess', { decide: () => ({ allowed: true }) });
    new TypertGatewayService(ctx, {
      websocketHeartbeatIntervalMs: 2000,
      streamInboxBytes: 262144,
      websocketCompression: 'deflate',
    });
    ctx.provide('connection', {
      fetch: {
        register(route: any) {
          registeredRoutes.set(route.path, route);
          return () => registeredRoutes.delete(route.path);
        },
      },
    });
    ctx.provide('commands', {
      register(cmd: any) {
        registeredCommands.set(cmd.name, cmd);
        return () => registeredCommands.delete(cmd.name);
      },
    });
    ctx.provide('sessionPersistence', {
      async open() {
        const err = new Error('not found');
        err.name = 'SessionPersistenceNotFoundError';
        throw err;
      },
      async create() {
        throw new Error('not implemented');
      },
    });
    ctx.provide('workspaceRegistry', {
      get: () => undefined,
    });

    const fiber = ctx.plugin(plugin, { dataDir });
    await fiber;

    expect(registeredRoutes.has(SHARE_INSPECT_PATH)).toBe(true);
    expect(registeredRoutes.has(SHARE_EXPORT_PATH)).toBe(true);
    expect(registeredRoutes.has(SHARE_IMPORT_PATH)).toBe(true);
    expect(registeredCommands.has('share')).toBe(true);

    const shareCmd = registeredCommands.get('share');
    expect(await shareCmd.handler({ rawInput: '' })).toEqual({
      kind: 'success',
      text: 'Opened dsh-share export dialog.',
    });
    expect(await shareCmd.handler({ rawInput: 'import' })).toEqual({
      kind: 'success',
      text: 'Opened dsh-share import dialog.',
    });
    const invalidRes = await shareCmd.handler({ rawInput: 'unknown' });
    expect(invalidRes.kind).toBe('error');
    expect(invalidRes.text).toContain('/share [export | import]');

    // Clean disposal removes routes & commands cleanly
    await fiber.dispose();
    expect(registeredRoutes.size).toBe(0);
    expect(registeredCommands.size).toBe(0);
  });
});
