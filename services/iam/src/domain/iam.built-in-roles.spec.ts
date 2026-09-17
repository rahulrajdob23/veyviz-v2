import { ForbiddenException } from '@nestjs/common';
import { IamService } from './iam.service';

function execResult<T>(value: T) {
  return {
    exec: jest.fn().mockResolvedValue(value),
  };
}

function leanExecResult<T>(value: T) {
  const exec = execResult(value);
  return {
    lean: jest.fn().mockReturnValue(exec),
    exec: exec.exec,
  };
}

function sortedLeanExecResult<T>(value: T) {
  const lean = leanExecResult(value);
  return {
    sort: jest.fn().mockReturnValue({
      lean: lean.lean,
    }),
  };
}

describe('IamService built-in roles', () => {
  it('returns built-in roles from the read path without writing', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      find: jest.fn().mockReturnValue(sortedLeanExecResult([])),
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      db: {
        startSession: jest.fn(),
      },
    };
    const rolePermissionModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      find: jest.fn().mockReturnValue(leanExecResult([])),
    };
    const bindingModel = {
      find: jest.fn().mockReturnValue(sortedLeanExecResult([])),
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const audit = {
      record: jest.fn(),
      list: jest.fn(),
    };

    const service = new IamService(
      permissionModel as never,
      roleModel as never,
      rolePermissionModel as never,
      bindingModel as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit as never,
    );

    const result = await service.listRoles('tenant-a');

    expect(permissionModel.updateOne).not.toHaveBeenCalled();
    expect(roleModel.updateOne).not.toHaveBeenCalled();
    expect(rolePermissionModel.updateOne).not.toHaveBeenCalled();
    expect(rolePermissionModel.deleteMany).not.toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'forensics.viewer',
          builtIn: true,
          permissionIds: expect.arrayContaining([
            'watchlist.people.read',
            'watchlist.matches.read',
            'forensics.searches.read',
          ]),
        }),
        expect.objectContaining({
          id: 'forensics.operator',
          builtIn: true,
          permissionIds: expect.arrayContaining([
            'forensics.searches.execute',
            'recording.files.read',
            'recording.signed_urls.export',
          ]),
        }),
        expect.objectContaining({
          id: 'forensics.admin',
          builtIn: true,
          permissionIds: expect.arrayContaining(['watchlist.alerting.configure']),
        }),
      ]),
    );
  });

  it('seeds immutable forensics roles through the explicit maintenance path', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      find: jest.fn(),
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      db: {
        startSession: jest.fn(),
      },
    };
    const rolePermissionModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      find: jest.fn(),
    };
    const bindingModel = {
      find: jest.fn(),
      deleteMany: jest.fn(),
    };
    const audit = {
      record: jest.fn().mockResolvedValue(undefined),
      list: jest.fn(),
    };

    const service = new IamService(
      permissionModel as never,
      roleModel as never,
      rolePermissionModel as never,
      bindingModel as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit as never,
    );

    const result = await service.seedBuiltInRoles('tenant-a', 'actor-1', 'req-1');

    expect(permissionModel.updateOne).toHaveBeenCalled();
    expect(roleModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'forensics.viewer' },
      expect.objectContaining({
        $set: expect.objectContaining({
          builtIn: true,
          status: 'active',
        }),
      }),
      { upsert: true },
    );
    expect(rolePermissionModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      roleId: 'forensics.viewer',
      permissionId: { $nin: expect.arrayContaining(['forensics.searches.read']) },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'actor-1',
        requestId: 'req-1',
        action: 'iam.roles.seed_built_in',
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        builtInRoleCount: 4,
      }),
    );
  });

  it('rejects edits and deletes for immutable built-in roles', async () => {
    const service = new IamService(
      {
        find: jest.fn(),
        updateOne: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
        db: {
          startSession: jest.fn(),
        },
      } as never,
      {
        find: jest.fn(),
      } as never,
      {
        deleteMany: jest.fn(),
      } as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      {
        record: jest.fn(),
      } as never,
    );

    await expect(
      service.upsertRole(
        {
          name: 'Forensics Viewer',
          permissionIds: ['forensics.searches.read'],
        },
        'tenant-a',
        'actor-1',
        'forensics.viewer',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.deleteRole('forensics.viewer', 'tenant-a', 'actor-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
